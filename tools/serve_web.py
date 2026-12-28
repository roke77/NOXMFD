#!/usr/bin/env python3
"""Shell harness over HTTP — exercises the real src/web/ pages in a browser without the game.

Serves the real src/web/ MFD shell and its web assets, so the UI can be driven end-to-end
without extracting C# blobs. The MAP iframe receives tools/preview-mock.js,
which supplies the synthetic/captured /stream data that the shell forwards to page iframes.

  /                  -> src/web/shell/classic/mfd.html
  /f35               -> src/web/shell/f35/f35.html      (the F-35 layout — see docs/layouts.md)
  /thrl-demo         -> tools/thrl-demo.html    (standalone THRL slider demo, no shell/mock needed)
  /config            -> preview runtime URLs        (localhost/LAN URL for this harness port)
  /map-view[?bare]   -> src/web/pages/map/map.html      (the base map iframe; mock injected here)
  /wpt               -> src/web/pages/wpt/wpt.html   (showcase route seeded into localStorage)
  /<page>            -> src/web/pages/<page>/<page>.html  (any page, e.g. /wpn /tgt)
  /weapon?...        -> captured weapon icon, or a mock 2:1 icon
  /hud-cat-icon?cat= -> captured HUD OPTIONS category glyph, or a mock icon
  /airframe[-layout] -> captured AVN silhouette assets when available
  /assets/<x>        -> src/web/<x>, falling back to preview/assets/<x> captures
  else               -> preview/<x>                 (*.js, manifest, ...)

The MAP page is the only EventSource('/stream') consumer, so the mock (which stubs /stream,
/map, /icon, /weapon) is injected into it here. The shell loads /map-view?bare absolutely.

/ and /f35 poll /__reload-token (max mtime across src/web/ + preview-mock.js) and reload the whole
shell on change, so an edit shows up without an alt-tab-and-refresh — see docs/live-reload.md.

Usage:
    python tools/serve_web.py            # serve on http://127.0.0.1:8782
    python tools/serve_web.py --port N
    python tools/serve_web.py --host 0.0.0.0   # also reachable from the LAN (needs a firewall allow)
    python tools/serve_web.py --open

Run tools/capture_assets.py while in-game to populate preview/captures/<timestamp>/ with real
assets — every run adds a new dated folder (a library, not one slot), and preview/captures/CURRENT
names whichever one is live here. To switch which capture is live, just overwrite that file with a
different folder's name; no server restart needed, it's read fresh on every request. Falls back to
the older single-slot preview/assets/manifest.json if neither CURRENT nor its target exist.
Ctrl+C to stop.
"""
import argparse
import base64
import contextlib
import copy
import hashlib
import http.server
import json
import os
import pathlib
import posixpath
import re
import socket
import socketserver
import sys
import threading
import time
import unicodedata
import urllib.parse
import uuid
import webbrowser

import keybinds_source

REPO = pathlib.Path(__file__).resolve().parent.parent
WEB = REPO / "src" / "web"
PREV = REPO / "preview"
MOCK = REPO / "tools" / "preview-mock.js"
CAPTURES = PREV / "captures"
LEGACY_MANIFEST = PREV / "assets" / "manifest.json"   # pre-library single-slot capture, still honored

# Pin one specific preview/captures/<name>/ folder, bypassing CURRENT entirely — set directly by a
# script that imports this module (capture_screenshots.py drives one capture at a time this way,
# without touching the shared CURRENT pointer a manually-running server elsewhere might depend on)
# or via --capture on the CLI. None means "follow CURRENT", the normal behavior.
CAPTURE_OVERRIDE = None


def _manifest_path():
    """CAPTURE_OVERRIDE if set, else whichever capture CURRENT names, else the old single-slot
    preview/assets/manifest.json. Resolved per-call (not cached) so switching either takes effect
    on the very next request — no server restart to preview a different capture."""
    if CAPTURE_OVERRIDE:
        p = CAPTURES / CAPTURE_OVERRIDE / "manifest.json"
        if p.exists():
            return p
    cur = CAPTURES / "CURRENT"
    if cur.exists():
        name = cur.read_text(encoding="utf-8").strip()
        p = CAPTURES / name / "manifest.json"
        if name and p.exists():
            return p
    return LEGACY_MANIFEST

WEAPON_SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">'
              '<rect width="200" height="100" fill="none" stroke="#39ff14" stroke-width="3"/>'
              '<circle cx="30" cy="50" r="18" fill="#39ff14"/>'
              '<rect x="60" y="40" width="120" height="20" fill="#39ff14"/>'
              '<text x="100" y="92" fill="#39ff14" font-size="14" text-anchor="middle" '
              'font-family="monospace">WPN</text></svg>')

# Mock TGT vehicle-type icon (the real ones are captured from Encyclopedia.i.vehicleTypes in-game).
# A simple square glyph so the preview shows the icon slot filled; the label carries the real name.
TGT_ICON_SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
                '<rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="#39ff14" '
                'stroke-width="2"/><circle cx="12" cy="12" r="3.5" fill="#39ff14"/></svg>')

# Mock BDF ship-type icon + faction logo (the real ones are captured from Encyclopedia.i.shipTypes /
# Faction.factionColorLogo in-game — see docs/bdf-page.md). A diamond glyph so the preview shows the
# icon slot filled for both the ship row and the header logo; labels/counts carry the real meaning.
BDF_ICON_SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
                '<polygon points="12,2 22,12 12,22 2,12" fill="none" stroke="#39ff14" '
                'stroke-width="2"/></svg>')

# Mock DOC kneeboard images (issue #82) — the real files live on disk (DocEndpoint.cs), so there's
# nothing to capture in-game; this is just a fixed mock list + one placeholder graphic per name, so
# the preview harness can exercise the index/image/NEXT/PREV flow without a real BepInEx install.
DOC_MOCK_FILES = ['heartland-diagram.png', 'kadena-approach.png', 'checklist-startup.jpg']
DOC_IMAGE_SVG_TEMPLATE = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">'
    '<rect width="400" height="300" fill="none" stroke="#39ff14" stroke-width="3"/>'
    '<text x="200" y="155" fill="#39ff14" font-size="18" text-anchor="middle" '
    'font-family="monospace">{name}</text></svg>')

# Mock TGP feed frame (the real one is a captured still off /tgp.mjpg — see capture_assets.py): a
# white-hot FLIR-style scene in the feed's 3:2, busy enough to judge label legibility over video —
# bright sky glare top-left, hot vehicles and buildings, dark ground.
TGP_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 480">'
    '<defs>'
    '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">'
    '<stop offset="0" stop-color="#d8d8d8"/><stop offset="1" stop-color="#7a7a7a"/></linearGradient>'
    '<linearGradient id="gnd" x1="0" y1="0" x2="0" y2="1">'
    '<stop offset="0" stop-color="#5a5a5a"/><stop offset="1" stop-color="#262626"/></linearGradient>'
    '<radialGradient id="hot"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
    '<filter id="blur"><feGaussianBlur stdDeviation="1.2"/></filter>'
    '</defs>'
    '<rect width="720" height="480" fill="url(#gnd)"/>'
    '<rect width="720" height="150" fill="url(#sky)"/>'
    '<circle cx="90" cy="40" r="120" fill="url(#hot)" opacity="0.6"/>'
    '<g filter="url(#blur)">'
    '<path d="M0 150 L80 128 L170 142 L260 118 L360 140 L470 112 L560 136 L640 120 L720 138 L720 160 L0 160Z" fill="#4a4a4a"/>'
    '<path d="M300 480 L380 160 L400 160 L520 480Z" fill="#3a3a3a"/>'
    '<path d="M345 480 L389 160 L391 160 L455 480Z" fill="#6e6e6e" opacity="0.5"/>'
    '<rect x="120" y="200" width="90" height="60" fill="#8c8c8c"/><rect x="120" y="190" width="90" height="12" fill="#a8a8a8"/>'
    '<rect x="230" y="215" width="50" height="45" fill="#7a7a7a"/>'
    '<rect x="540" y="190" width="110" height="70" fill="#858585"/><rect x="560" y="210" width="20" height="14" fill="#f0f0f0"/>'
    '<g fill="#1e1e1e"><circle cx="40" cy="300" r="26"/><circle cx="75" cy="320" r="22"/><circle cx="650" cy="330" r="30"/>'
    '<circle cx="690" cy="300" r="24"/><circle cx="600" cy="420" r="34"/><circle cx="100" cy="430" r="30"/></g>'
    '<g fill="#f4f4f4"><rect x="408" y="282" width="46" height="20" rx="4"/><rect x="420" y="272" width="20" height="12" rx="3"/>'
    '<rect x="352" y="232" width="34" height="15" rx="3"/></g>'
    '<rect x="380" y="300" width="100" height="10" fill="#fff" opacity="0.35"/>'
    '</g>'
    '<g stroke="#000" stroke-width="2" fill="none" opacity="0.8">'
    '<path d="M360 220 V230 M360 250 V260 M340 240 H350 M370 240 H380"/></g>'
    '</svg>')

MIME = {'.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.html': 'text/html',
        '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg'}


def _mime(rel):
    return MIME.get(os.path.splitext(rel)[1], 'application/octet-stream')


def _capture_injection():
    """If a capture exists, a <script> exposing the real frame + assets."""
    m = _manifest()
    if not m:
        return ""
    frame = json.dumps(m.get("frame", {})).replace("</", "<\\/")
    assets = json.dumps(m.get("assets", {})).replace("</", "<\\/")
    return ("<script>\n"
            f"window.__PREVIEW_FRAME__ = {frame};\n"
            f"window.__PREVIEW_ASSETS__ = {assets};\n"
            "</script>\n")


def _manifest():
    p = _manifest_path()
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _asset_ref(key):
    ref = (_manifest().get("assets") or {}).get(key)
    return ref if isinstance(ref, str) else None


def _asset_json(key):
    val = (_manifest().get("assets") or {}).get(key)
    return val if isinstance(val, dict) else None


def _captured_or(key, fallback_fn):
    """A capture's inlined JSON (hud-options/wpt-options/rates-config) if present, else the
    harness's own hand-authored mock — same fallback shape every other captured asset uses."""
    val = _asset_json(key)
    return json.dumps(val).encode('utf-8') if val is not None else fallback_fn()


def _preview_asset_path(ref):
    rel = posixpath.normpath(ref).lstrip('/\\')
    fp = (PREV / pathlib.Path(*rel.split('/'))).resolve()
    try:
        fp.relative_to(PREV.resolve())
    except ValueError:
        return None
    return fp


def _map_page(telemetry_only=False):
    """The MAP page (src/web/pages/map/map.html) with the mock (+ any capture) injected before
    </head>, so its EventSource('/stream') and /map,/icon,/weapon fetches resolve in the browser.
    Built fresh per request so edits to map.html / the mock show up on reload."""
    page = WEB / "services" / "telemetry-tap.html" if telemetry_only else WEB / "pages" / "map" / "map.html"
    html = page.read_text(encoding="utf-8")
    mock = MOCK.read_text(encoding="utf-8").strip()
    injection = _capture_injection() + mock + "\n" + _wpt_seed_script()
    return html.replace("</head>", injection + "</head>", 1).encode("utf-8")


def _tgt_page():
    """The TGT page with a fetch wrapper that, once a /command POST lands, nudges the MAP iframe's
    mock stream (preview-mock.js) to re-poll /__preview-push right away — TGT's header sort
    (tgt.sort) otherwise waits up to that poll's 1.5s interval to show."""
    html = (WEB / "pages" / "tgt" / "tgt.html").read_text(encoding="utf-8")
    nudge = ("<script>(function(){const f=window.fetch.bind(window);window.fetch=function(i,o){"
             "const p=f(i,o);if(String(i).indexOf('/command')===0)p.then(function(){"
             "try{new BroadcastChannel('preview-push').postMessage(1);}catch(e){}});return p;};})();</script>\n")
    return html.replace("</head>", nudge + "</head>", 1).encode("utf-8")


def _wpt_page():
    """The WPT page (src/web/pages/wpt/wpt.html) with the showcase route seeded before </head> —
    unlike map.html above it has no /stream mock to inject, just the localStorage seed, since WPT
    can be opened standalone without MAP ever loading (the seed can't rely on map.html having run
    first)."""
    html = (WEB / "pages" / "wpt" / "wpt.html").read_text(encoding="utf-8")
    return html.replace("</head>", _wpt_seed_script() + "</head>", 1).encode("utf-8")


def _reload_token():
    """max(mtime) across every served web asset (see docs/live-reload.md) — a cheap comparable
    value that changes whenever a saved edit would change what the browser sees. Includes MOCK
    since the MAP page's mock injection is as much "what a browser sees" as src/web/ itself.
    Also includes the CURRENT pointer file (so re-pointing which capture is live triggers a
    reload) and the currently-active capture folder itself (so a fresh capture_assets.py run —
    new/updated icons, map.jpg, screenshots — does too), rather than every capture in the library:
    old captures aren't served, so their mtimes are noise a rebuild wouldn't touch anyway."""
    newest = MOCK.stat().st_mtime
    for fp in WEB.rglob("*"):
        if fp.is_file():
            newest = max(newest, fp.stat().st_mtime)
    cur = CAPTURES / "CURRENT"
    if cur.exists():
        newest = max(newest, cur.stat().st_mtime)
    manifest = _manifest_path()
    if manifest.exists():
        for fp in manifest.parent.rglob("*"):
            if fp.is_file():
                newest = max(newest, fp.stat().st_mtime)
    return newest


_RELOAD_WATCHER_SCRIPT = """
<script>
(function () {
  var last = null;
  function poll() {
    fetch('/__reload-token', { cache: 'no-store' }).then(function (r) { return r.text(); })
      .then(function (t) {
        if (last !== null && t !== last) { window.location.reload(); return; }
        last = t;
      }).catch(function () { /* server restarting or unreachable — next poll retries */ });
  }
  poll();
  setInterval(poll, 750);
})();
</script>
"""


def _shell_page(fp):
    """A top-level shell page (mfd.html / f35.html) with the live-reload watcher spliced before
    </head> — see docs/live-reload.md. Built fresh per request, same as _map_page()/_wpt_page(),
    so edits to the shell itself show up on reload too. Only the two top-level shells get this:
    a full-page reload there already re-fetches every iframe/pane beneath it, so injecting the
    same watcher into every individual page would just mean duplicate reload triggers."""
    html = fp.read_text(encoding="utf-8")
    return html.replace("</head>", _RELOAD_WATCHER_SCRIPT + "</head>", 1).encode("utf-8")


def _detect_lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 65530))
            ip = sock.getsockname()[0]
        return "" if not ip or ip.startswith("127.") or ip.startswith("0.") else ip
    except OSError:
        return ""


def _plugin_version():
    """Read <Version> straight from NOXMFD.csproj so the harness mock never drifts from the real
    plugin version the DLL would actually report."""
    m = re.search(r"<Version>([^<]+)</Version>", (REPO / "NOXMFD.csproj").read_text(encoding="utf-8"))
    return m.group(1) if m else "0.0.0"


def _config(port):
    lan_ip = _detect_lan_ip()
    return json.dumps({
        "localhost": f"http://localhost:{port}",
        "lanUrl": f"http://{lan_ip}:{port}" if lan_ip else "",
        "nameUrl": f"http://noxmfd.local:{port}" if lan_ip else "",   # the plugin's default LanName
        "port": port,
        "version": _plugin_version(),
    }).encode("utf-8")


def _preview_push(query):
    """Change-gated snapshots for preview-mock.js's synthetic SSE connection."""
    previous = urllib.parse.parse_qs(query)
    _screen_seen(previous.get("cid", [""])[0])
    snapshots = {
        "sqd": _squad_state(),
        "td-state": _td_state(),
        "stat-state": _stat_state(),
        "wpt-options": _captured_or("wpt-options", _wpt_options),
        "keybinds-config": _keybinds_config(),
        "hud-options": _captured_or("hud-options", _hud_options),
        "server-players": _server_players(),
        "themes": _themes_state(),
        "sysdmg": _sysdmg(),
        "master-mode": _master_mode_state(),
        "screens": _screens_state(),
    }
    hashes = {}
    events = {}
    for name, payload in snapshots.items():
        digest = hashlib.sha1(payload).hexdigest()[:12]
        hashes[name] = digest
        if previous.get(name, [""])[0] != digest:
            events[name] = json.loads(payload)
    return json.dumps({"hashes": hashes, "events": events, "tgtSort": TGT_SORT}).encode("utf-8")


# Mock of the plugin's /hud-options (TelemetryServer.RefreshHudOptions). A real in-game snapshot,
# so the HUD page can be built and eyeballed in the harness. The write side (hud.set/hud.mode) has
# no mock — commands POST and are swallowed — so toggles here won't change this response; that path
# is only testable in game.
def _hud_options():
    veh = ["TRUCK", "UGV", "LCV", "AFV", "MBT", "ART", "AAA", "IR_SAM", "R_SAM", "RDR"]
    bld = ["CIV", "FAC", "RDR", "DEP", "HGR", "DEF", "AMMO"]
    current = PRESETS[PRESET_STATE["current"] - 1]
    return json.dumps({
        "mode": 1,  # GUN
        "modes": ["NAV", "GUN", "A2A", "A2G", "EW", "LOG"],
        "categories": [False, True, False, False, True, False, False],
        "vehicles":  [{"n": n, "on": True} for n in veh],
        "buildings": [{"n": n, "on": True} for n in bld],
        # native-HUD declutter flags (HudDeclutterConfig) — true = that widget is hidden. One hidden
        # here so the off state is visible in the harness. The write side (declutter.set) has no mock.
        "declutter": {"weapon": False, "minimap": True, "boxes": False, "feed": False},
        # Current HUD preset (issue #50 follow-up) — index/name only, stateful via PRESET_STATE/
        # PRESETS below so the preset label follows a save/rename/load in the harness.
        "preset": {"index": current["index"], "name": current["name"]},
    }).encode("utf-8")


# Mock of the plugin's /wpt-options (RouteStore.RoutesJson, docs/hud-waypoint-indicator.md) — a
# real snapshot pulled from a local mod session's BepInEx/config/com.roque.NOXMFD.routes.json
# (2026-08-19), so MAP/WPT have real routes to render in the harness instead of "NO ROUTES YET".
# Static, same as _hud_options — the write side (wpt.* commands) has no mock, POSTs are swallowed,
# so editing here won't change this response; that path is only testable in game. sharedBy/
# sharedWithSquad/pendingShared (docs/squadron-transport.md) are sample data purely so the
# accept/reject, read-only-shared-route, and SQD-label UI states have something to render — same
# reasoning as _SQD's roster mock.
#
# This whole mock is a squad MEMBER's view, not the leader's (see the SQD page's own mock role) —
# sharedWithSquad is a LEADER-only flag (RouteStore.ShareRoute/BroadcastIfShared never set it for
# anyone else), so the pilot's own two routes below (RT-8F6A9, RT-3F9C1) must NOT carry it. The
# only route that legitimately gets the SQD label here is RT-6CA67, accepted FROM the leader
# (sharedBy), same as it would be for a real member.
def _wpt_options():
    return json.dumps({
        # Routes remain available for R+/R- while the no-route stop makes steer-point guidance and
        # the S+/S- relabeling visible by default.
        "activeRouteId": None,
        "activeSteerPointId": "s_preview_ip",
        "routes": [
            {
                # This pilot's OWN route, made locally — not shared, no SQD label (see file header).
                "id": "r_6422161b6ecd4e0e8bc0a99c627ef397", "name": "RT-8F6A9", "nextIndex": 4,
                "sharedBy": "",
                "waypoints": [
                    {"id": "w_df45b83cc4e5402cbf3be75e38f6103b", "name": "", "x": 7526.1,  "z": 8584.3},
                    {"id": "w_7f942f59e2104b50b8776839711810c3", "name": "", "x": 18355.2, "z": 8135.4},
                    {"id": "w_5226ee45a18244d0a4dee68cf235232c", "name": "", "x": 20805.4, "z": 16982.0},
                    {"id": "w_16ec2f57b0c54914aae8ec4ebf17e4d3", "name": "", "x": 18504.9, "z": 22462.1},
                    {"id": "w_9254e5131a064af7bb83f32dc85f89ac", "name": "", "x": 8741.8,  "z": 23303.7},
                    {"id": "w_f492fa611502406fb594bed119f4eebc", "name": "", "x": 24847.2, "z": 26224.2},
                    {"id": "w_588fe2417e7f4badb016d8b41a473cda", "name": "", "x": 28691.2, "z": 16196.3},
                ],
            },
            {
                "id": "r_1dd9973ab97c415e8256e829921a2320", "name": "RT-6CA67", "nextIndex": 4,
                "sharedBy": "Foxtrot",
                "waypoints": [
                    {"id": "w_5eb7026834e0487982503ddf63a8ac07", "name": "", "x": 7113.0,  "z": 8578.7},
                    {"id": "w_5d989cdca24146deadf7d72527295197", "name": "", "x": 21153.2, "z": 7571.6},
                    {"id": "w_23d2e0ac003e4bb2ab8758283d7be41d", "name": "", "x": 27480.7, "z": 18649.8},
                    {"id": "w_befad7e5757848928451f81123c0a6cf", "name": "", "x": 19925.4, "z": 29130.0},
                    {"id": "w_9242d06d1e20411eac306da4b9a0078e", "name": "", "x": 6829.6,  "z": 21828.5},
                ],
            },
            {
                # Also this pilot's OWN route, made locally, not active — again no SQD label; a
                # member has no way to put one on a route of their own (see file header).
                "id": "r_3f9c1a2b4e5d4c8ba17092836451affc", "name": "RT-3F9C1", "nextIndex": 2,
                "sharedBy": "",
                "waypoints": [
                    {"id": "w_a15c8e2f9b3a4d6c8e0f1a2b3c4d5e6f", "name": "IP",  "x": 9820.4,  "z": 11230.7},
                    {"id": "w_b26d9f3a0c4b5e7d9f1a2b3c4d5e6f70", "name": "",    "x": 15410.2, "z": 14880.5},
                    {"id": "w_c37e0a4b1d5c6f8e0a2b3c4d5e6f7081", "name": "",    "x": 21005.9, "z": 9720.3},
                ],
            },
        ],
        "steerPoints": [
            {"id": "s_preview_ip", "name": "INGRESS", "x": 7526.1, "z": 8584.3,
             "sharedBy": "", "sharedWithSquad": False},
            {"id": "s_preview_tanker", "name": "TANKER", "x": 13200.0, "z": 11800.0,
             "sharedBy": "Foxtrot", "sharedWithSquad": False},
        ],
        # Where the aircraft was when INGRESS became the target (RouteStore.TrackDirectTo): the
        # HSI's direct-to course origin.
        "directTo": {"x": 2000.0, "z": 1500.0},
        "pendingShared": [
            {"id": "r_sample_pending_share", "name": "RT-9B21C", "fromName": "Foxtrot", "waypointCount": 6},
        ],
        "pendingSharedSteerPoints": [
            {"id": "s_sample_pending", "name": "HOLD NORTH", "fromName": "Foxtrot", "x": 20500.0, "z": 27800.0},
        ],
    }).encode("utf-8")


# Mock of the plugin's /rates-config, so MAP CFG/TGP CFG controls have something to initialize
# from in the harness. The write
# side (rates.set) has no mock — commands POST and are swallowed — so moving a slider/button here
# won't change this response; that path is only testable in game.
def _rates_config():
    return json.dumps({
        "fastHz": 10,
        "contactHz": 4,
        "tgpHz": 15,
        "tgpResolution": "native",
        "tgpJpegQuality": "mid",
        "tgpQuality": "native",
        "tgpSuppressNative": False,
        "mapShowPlayerNames": False,
        "mapCallsignColors": True,
        "callsignSet": True,
        "mapContactOpacity": 100,
        "mapFilteredContacts": "game",
        "mapBlendOverlaps": False
    }).encode("utf-8")


# Stateful mock of the plugin's ThemeStore (CFG > UI, issue 105): /themes, /colors-override.css,
# the "themes" push and the theme.* commands, so the UI page and the shells' live repaint work in
# the harness. The token list is read from ThemeColors.cs so it can't drift from the plugin's.
THEME_TOKENS = re.findall(r'"(--no-[\w-]+)"', re.search(r'Tokens\s*=\s*\{(.*?)\};',
                          (REPO / "src" / "plugin" / "Stores" / "ThemeColors.cs").read_text(encoding="utf-8"), re.S).group(1))
# Saved themes to start from, unlike the folder's Dusk and Monokai: Arctic (ice blue on navy), Dracula
# (draculatheme.com's palette), Elite (Elite Dangerous' orange HUD) and Star (Star Citizen's blue UI).
THEMES = [
    {"id": "t_arctic", "name": "Arctic", "colors": {
        "--no-green-rgb": "#5ce1ff", "--no-white-rgb": "#e8f6ff", "--no-red-rgb": "#ff5c7a",
        "--no-amber-rgb": "#ffd166", "--no-gray-rgb": "#4a6275", "--no-bg": "#06121c",
        "--no-panel-border": "#1c3a4f", "--no-ink": "#041018", "--no-squad-rgb": "#9b8cff",
        "--no-route-cyan": "#b8f2ff", "--no-target-orange": "#ffa94d"}},
    {"id": "t_dracula", "name": "Dracula", "colors": {
        "--no-green-rgb": "#50fa7b", "--no-white-rgb": "#f8f8f2", "--no-red-rgb": "#ff5555",
        "--no-amber-rgb": "#ffb86c", "--no-gray-rgb": "#6272a4", "--no-bg": "#282a36",
        "--no-panel-border": "#44475a", "--no-ink": "#282a36", "--no-squad-rgb": "#8be9fd",
        "--no-purple-rgb": "#bd93f9", "--no-blue-rgb": "#8be9fd", "--no-friendly-blue": "#8be9fd",
        "--no-hud-friendly": "#8be9fd", "--no-threat-white": "#f8f8f2", "--no-threat-yellow": "#f1fa8c",
        "--no-threat-red": "#ff5555", "--no-jam-yellow-rgb": "#f1fa8c", "--no-route-cyan": "#8be9fd",
        "--no-reached-gray": "#6272a4", "--no-target-orange": "#ffb86c", "--no-hsd-pink-rgb": "#ff79c6",
        "--no-hsd-yellow-rgb": "#f1fa8c"}},
    {"id": "t_elite", "name": "Elite", "colors": {
        "--no-green-rgb": "#ff6600", "--no-white-rgb": "#ffd3a0", "--no-red-rgb": "#ff1f3d",
        "--no-amber-rgb": "#ffcc00", "--no-gray-rgb": "#6b4a2b", "--no-bg": "#0a0603",
        "--no-panel-border": "#3d2205", "--no-ink": "#0a0603", "--no-squad-rgb": "#29b6ff",
        "--no-purple-rgb": "#c06bff", "--no-blue-rgb": "#3fa9ff", "--no-friendly-blue": "#3fa9ff",
        "--no-hud-friendly": "#3fa9ff", "--no-route-cyan": "#4fc3ff", "--no-target-orange": "#ffe14d"}},
    {"id": "t_star", "name": "Star", "colors": {
        "--no-green-rgb": "#35b6ec", "--no-white-rgb": "#e6f4ff", "--no-red-rgb": "#ff4d4d",
        "--no-amber-rgb": "#ffbb00", "--no-gray-rgb": "#4f6f82", "--no-bg": "#0d1a24",
        "--no-panel-border": "#1c4d6e", "--no-ink": "#0d1a24", "--no-squad-rgb": "#9bc3d1",
        "--no-purple-rgb": "#a98bff", "--no-blue-rgb": "#3d7bff", "--no-friendly-blue": "#4f9dff",
        "--no-hud-friendly": "#35b6ec", "--no-route-cyan": "#7fe3ff", "--no-target-orange": "#ff8a3d"}},
]
THEME_STATE = {"active": "default"}
# The plugin's drop-in themes folder (BepInEx/config/NOXMFD/themes) stands in as preview/themes here
# (gitignored with the rest of preview/): read on start and on theme.rescan, read-only like DEFAULT.
THEMES_DIR = REPO / "preview" / "themes"
# Option tokens (the SOI line's style and width): token → [(word, served CSS)], from ThemeColors.Options.
THEME_OPTIONS = {tok: [tuple((o + "=" + o).split("=")[:2]) for o in re.findall(r'"([^"]+)"', body)]
                 for tok, body in re.findall(r'\["(--no-[\w-]+)"\]\s*=\s*new\[\]\s*\{([^}]*)\}',
                                             (REPO / "src" / "plugin" / "Stores" / "ThemeColors.cs").read_text(encoding="utf-8"))}


def _theme_norm(token, value):
    """ThemeColors.Normalize: lowercase #rrggbb, or an option token's word; None when invalid."""
    if token not in THEME_TOKENS or not isinstance(value, str):
        return None
    if token in THEME_OPTIONS:
        return next((w for w, _ in THEME_OPTIONS[token] if w == value.lower()), None)
    return value.lower() if re.fullmatch(r"#[0-9a-fA-F]{6}", value) else None


# Theme files key colours by role name (ThemeColors.FileKeys, index for index with Tokens).
THEME_FILE_KEYS = dict(zip(re.findall(r'"([a-z0-9-]+)"', re.search(r'FileKeys\s*=\s*\{(.*?)\};',
                       (REPO / "src" / "plugin" / "Stores" / "ThemeColors.cs").read_text(encoding="utf-8"), re.S).group(1)),
                       THEME_TOKENS))
FILE_THEMES = []


def _scan_theme_folder():
    found = []
    if THEMES_DIR.is_dir():
        for fp in sorted(THEMES_DIR.glob("*.json"), key=lambda f: f.name.lower())[:50]:
            try:
                data = json.loads(fp.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if not isinstance(data, dict):
                continue
            colors = {THEME_FILE_KEYS[k.lower()]: _theme_norm(THEME_FILE_KEYS[k.lower()], v)
                      for k, v in (data.get("colors") or {}).items()
                      if k.lower() in THEME_FILE_KEYS and _theme_norm(THEME_FILE_KEYS[k.lower()], v)}
            name = str(data.get("name") or fp.stem).strip()[:32]
            if colors and name:
                found.append({"id": "f_" + fp.name.lower(), "name": name, "colors": colors, "file": True})
    FILE_THEMES[:] = found
    if THEME_STATE["active"] != "default" and not _theme_active():
        THEME_STATE["active"] = "default"


def _theme_active():
    return next((t for t in THEMES + FILE_THEMES if t["id"] == THEME_STATE["active"]), None)


def _theme_css(colors):
    parts = []
    for token in THEME_TOKENS:
        hexv = colors.get(token)
        if not hexv:
            continue
        if token in THEME_OPTIONS:
            val = dict(THEME_OPTIONS[token]).get(hexv, hexv)
        else:
            val = ", ".join(str(int(hexv[i:i + 2], 16)) for i in (1, 3, 5)) if token.endswith("-rgb") else hexv
        parts.append(f"{token}:{val};")
    return ":root{" + "".join(parts) + "}" if parts else ""


def _theme_code(t):
    payload = json.dumps({"n": t["name"], "c": t["colors"]}, separators=(",", ":"))
    return "NOXT1:" + base64.b64encode(payload.encode("utf-8")).decode("ascii")


def _themes_state():
    active = _theme_active()
    return json.dumps({
        "active": active["id"] if active else "default",
        "css": _theme_css(active["colors"]) if active else "",
        "themes": [dict(t, code=_theme_code(t)) for t in THEMES + FILE_THEMES],
    }).encode("utf-8")


def _theme_unique(name, exclude=None):
    taken = {"DEFAULT"} | {t["name"] for t in THEMES + FILE_THEMES if t["id"] != exclude}
    if name not in taken:
        return name
    n = 2
    while f"{name} ({n})" in taken:
        n += 1
    return f"{name} ({n})"


def _theme_add(name, colors):
    if len(THEMES) >= 20:
        return False
    t = {"id": f"t_{uuid.uuid4().hex}", "name": _theme_unique(name[:32]), "colors": colors}
    THEMES.append(t)
    THEME_STATE["active"] = t["id"]
    return True


_scan_theme_folder()


def _theme_command(env):
    cmd, bind = env.get("cmd", ""), env.get("bind", "")
    if cmd == "theme.rescan":
        _scan_theme_folder()
        return True
    active = _theme_active()
    name = (env.get("wname") or "").strip()
    if cmd == "theme.create" and name:
        return _theme_add(name, dict(active["colors"]) if active and bind != "default" else {})
    if cmd == "theme.import":
        try:
            code = (env.get("text") or "").strip()
            data = json.loads(base64.b64decode(code[len("NOXT1:"):]).decode("utf-8")) if code.startswith("NOXT1:") else None
        except ValueError:
            data = None
        if not data or not str(data.get("n", "")).strip():
            return False
        colors = {k: _theme_norm(k, v) for k, v in (data.get("c") or {}).items() if _theme_norm(k, v)}
        return _theme_add(str(data["n"]).strip(), colors)
    if cmd == "theme.select" and (bind == "default" or any(t["id"] == bind for t in THEMES + FILE_THEMES)):
        THEME_STATE["active"] = bind
        return True
    row = next((t for t in THEMES if t["id"] == bind), None)
    if cmd == "theme.rename" and row and name:
        row["name"] = _theme_unique(name[:32], bind)
        return True
    if cmd == "theme.delete" and row:
        THEMES.remove(row)
        if THEME_STATE["active"] == bind:
            THEME_STATE["active"] = "default"
        return True
    token, value = env.get("group") or "", env.get("text") or ""
    if active and active.get("file"):
        active = None   # folder themes are read-only
    if cmd == "theme.set-color" and active and _theme_norm(token, value):
        active["colors"][token] = _theme_norm(token, value)
        return True
    if cmd == "theme.reset-color" and active:
        if token:
            active["colors"].pop(token, None)
        else:
            active["colors"].clear()
        return True
    return False


def _rates_config_merged():
    val = _asset_json("rates-config")
    if val is None:
        return _rates_config()
    merged = json.loads(_rates_config())   # a capture predating a field keeps the mock's default
    merged.update(val)
    return json.dumps(merged).encode("utf-8")


# Stateful mock of the plugin's /squad + /server-players + sqd.* commands
# (docs/squadron-transport.md, docs/self-callsign.md), so the SQD page can be exercised here without
# Steam or a second real player. `ready` is True so the page renders; the real plugin reports False
# on a non-Steam launch and shows the unavailable notice instead. The transport itself is NOT
# simulated between separate processes — there's only one browser here — so an invited mock player
# "accepts" on a short countdown (see _SQD["pendingSent"]) rather than a real accept round-trip,
# just enough to exercise both the "awaiting response" and "joined" UI states. sqd.send is accepted
# and dropped, since there is no real peer here to receive it.
#
# Every pilot flies under their own callsign (issue #107), whatever squad they are in: _CALLSIGNS maps
# a SteamID to (callsign, flight, number), and this pilot's own is _SELF_CALLSIGN. The default state
# below is this pilot as the squad LEADER of the squad "TALON 1" whose members fly under callsigns
# that don't match it. sqd.create's `index` field carries the squad's flight number the same way the
# real plugin's CommandDispatcher reads it; sqd.set-self-callsign carries the callsign in `name`, its
# flight in `index` and its number in `n`.
# NOTE this deliberately does NOT match _wpt_options()'s own default scenario, which is a squad
# MEMBER who accepted a route from leader "Foxtrot" — a leader can't hold a pending/accepted share
# from themselves, so once one of these two mocks needs to show the leader's own view, "SQD and WPT
# agree on one persona" can't hold for both at once. Foxtrot is kept as an ordinary member here.
_SQD_SELF = "76561198000000001"
_SQD_SELF_NAME = "Falcon"   # only meaningful while role == leader — see _squad_state's selfName
# Only meaningful while role == leader too (see _squad_state's selfAircraft). All aircraft below
# have real captured icons in preview/assets/manifest.json (from actual in-game capture sessions —
# see preview/captures/), pulled in from live captures rather than guessed names.
_SQD_SELF_AIRCRAFT = "EW-25 Medusa"
_SELF_CALLSIGN = {"callsign": "TALON", "flight": 1, "number": 1}
# Callsign names pinned at the top of the SQD pickers (sqd.favorite-callsign), at most 3.
_FAVORITES = ["TALON", "VIPER"]
# The callsigns.txt list (CustomCallsigns.cs), empty = the page's built-in list. Set from the browser
# console with sendCommand('sqd.mock-callsigns', {names: ['GHOST', 'STORM']}); names: [] clears it.
_CUSTOM_CALLSIGNS = []


def _visible_favorites():
    # PilotCallsign.Visible: favorites outside the custom list stay stored but aren't shown or counted.
    return [f for f in _FAVORITES if not _CUSTOM_CALLSIGNS or f in _CUSTOM_CALLSIGNS][:3]

# Faction-mates in the match who aren't in this pilot's squad, as /server-players lists them.
# `update` marks a NOXMFD too old to squad with this one.
_SERVER_PLAYERS = [
    {"id": "76561198000000005", "name": "Widow", "aircraft": "SAH-46 Chicane", "update": False},
    {"id": "76561198000000006", "name": "Reaper", "aircraft": "FS-20 Vortex", "update": True},
    {"id": "76561198000000007", "name": "Nightingale", "aircraft": "FS-12 Revoker", "update": False},
]
_SERVER_PLAYER_AIRCRAFT = {"Widow": "SAH-46 Chicane", "Reaper": "FS-20 Vortex", "Nightingale": "FS-12 Revoker"}

# SteamID -> (callsign, flight, number) for every pilot who has one. This pilot's own is added from
# _SELF_CALLSIGN; Reaper has none (an older NOXMFD).
_CALLSIGNS = {
    "76561198000000002": ("TALON", 1, 2),      # Foxtrot
    "76561198000000003": ("REAPER", 2, 1),     # Ghost: a TALON 1 member under another callsign
    "76561198000000004": ("TALON", 1, 4),      # Havoc: shares TALON 1-4 with brickwall
    "76561198000000005": ("COLT", 2, 1),       # Widow
    "76561198000000007": ("PYTHON", 5, 2),     # Nightingale
    "76561198000000010": ("VIPER", 2, 1),      # DeckJockey
    "76561198000000011": ("VIPER", 2, 2),      # mav_rx
    "76561198000000012": ("VIPER", 2, 3),      # nightjar
    "76561198000000020": ("TALON", 1, 3),      # Hollowpoint
    "76561198000000021": ("TALON", 1, 4),      # brickwall: shares TALON 1-4 with Havoc
    "76561198000000030": ("ENFIELD", 3, 1),    # Ozone
    "76561198000000031": ("ENFIELD", 3, 2),    # Pixel_Pete
}

_SQD = {
    # leaderId/leaderName stay "" while role == leader — Squad.cs never sets them for its own
    # leader (BuildStateJson), only for a MEMBER's view of who leads them.
    "role": "leader", "leaderId": "", "leaderName": "", "callsign": "TALON", "flight": 1,
    "members": [
        {"id": "76561198000000002", "name": "Foxtrot", "aircraft": "KR-67 Ifrit"},
        {"id": "76561198000000003", "name": "Ghost",   "aircraft": "FS-12 Revoker"},
        {"id": "76561198000000004", "name": "Havoc",   "aircraft": "FS-12 Revoker"},
    ],
    "pendingSent": {}, "pendingInvites": [],
    "noticeSeq": 0, "notice": "",
}
_SQD_ACCEPT_POLLS = 2   # how many /squad reads a pending mock invite stays "awaiting response"

# Every squad in the mock faction (docs/faction-broadcast.md); state.faction lists the ones this
# pilot is not in. TALON 1 clashes with the default leader scenario's own TALON 1 on purpose, so
# the SAME DESIGNATION warnings show.
_FACTION_SQUADS = [
    {"leader": "76561198000000010", "callsign": "VIPER", "flight": 2, "members": [
        {"id": "76561198000000010", "name": "DeckJockey", "leader": True,  "aircraft": "EW-25 Medusa"},
        {"id": "76561198000000011", "name": "mav_rx",     "leader": False, "aircraft": "FS-12 Revoker"},
        {"id": "76561198000000012", "name": "nightjar",   "leader": False, "aircraft": "FS-20 Vortex"},
    ]},
    {"leader": "76561198000000020", "callsign": "TALON", "flight": 1, "members": [
        {"id": "76561198000000020", "name": "Hollowpoint", "leader": True,  "aircraft": "KR-67 Ifrit"},
        {"id": "76561198000000021", "name": "brickwall",   "leader": False, "aircraft": "KR-67 Ifrit"},
    ]},
    {"leader": "76561198000000030", "callsign": "ENFIELD", "flight": 3, "members": [
        {"id": "76561198000000030", "name": "Ozone",      "leader": True,  "aircraft": "SAH-46 Chicane"},
        {"id": "76561198000000031", "name": "Pixel_Pete", "leader": False, "aircraft": "FS-12 Revoker"},
    ]},
]

# The SQD states, switched from the browser console with
# sendCommand('sqd.mock', {name: 'leader' | 'flight' | 'member' | 'invited' | 'nocallsign' | 'none'}).
# `self` is this pilot's own callsign in that scenario (None = none set); "invited" gives it the
# same callsign as Widow so the duplicate warnings show.
_SQD_SCENARIOS = {
    "leader": {"role": "leader", "leaderId": "", "leaderName": "", "callsign": "TALON", "flight": 1,
               "self": {"callsign": "TALON", "flight": 1, "number": 1},
               "members": [
                   {"id": "76561198000000002", "name": "Foxtrot", "aircraft": "KR-67 Ifrit"},
                   {"id": "76561198000000003", "name": "Ghost",   "aircraft": "FS-12 Revoker"},
                   {"id": "76561198000000004", "name": "Havoc",   "aircraft": "FS-12 Revoker"}],
               "pendingInvites": []},
    # Five pilots, one without an aircraft: every row state the STAT page has.
    "flight": {"role": "leader", "leaderId": "", "leaderName": "", "callsign": "TALON", "flight": 1,
               "self": {"callsign": "TALON", "flight": 1, "number": 1},
               "members": [
                   {"id": "76561198000000002", "name": "Foxtrot", "aircraft": "KR-67 Ifrit"},
                   {"id": "76561198000000003", "name": "Ghost",   "aircraft": "FS-12 Revoker"},
                   {"id": "76561198000000004", "name": "Havoc",   "aircraft": "FS-12 Revoker"},
                   {"id": "76561198000000007", "name": "Nightingale", "aircraft": ""}],
               "pendingInvites": []},
    "member": {"role": "member", "leaderId": "76561198000000010", "leaderName": "DeckJockey",
               "leaderAircraft": "EW-25 Medusa",
               "callsign": "VIPER", "flight": 2,
               "self": {"callsign": "MAGNUM", "flight": 4, "number": 1},
               "members": [
                   {"id": _SQD_SELF, "name": "Falcon", "aircraft": "FS-12 Revoker"},
                   {"id": "76561198000000012", "name": "nightjar", "aircraft": "FS-20 Vortex"}],
               "pendingInvites": []},
    "invited": {"role": "none", "leaderId": "", "leaderName": "", "callsign": "", "flight": 1, "members": [],
                "self": {"callsign": "COLT", "flight": 2, "number": 1},
                "pendingInvites": [
                    {"leaderId": "76561198000000010", "leaderName": "DeckJockey", "callsign": "VIPER", "flight": 2,
                     "members": [{"id": "76561198000000011", "name": "mav_rx"},
                                 {"id": "76561198000000012", "name": "nightjar"}]},
                    {"leaderId": "76561198000000030", "leaderName": "Ozone", "callsign": "ENFIELD", "flight": 3,
                     "members": [{"id": "76561198000000031", "name": "Pixel_Pete"}]}]},
    "nocallsign": {"role": "none", "leaderId": "", "leaderName": "", "callsign": "", "flight": 1, "members": [],
                   "self": None,
                   "pendingInvites": [
                       {"leaderId": "76561198000000010", "leaderName": "DeckJockey", "callsign": "VIPER", "flight": 2,
                        "members": [{"id": "76561198000000011", "name": "mav_rx"},
                                    {"id": "76561198000000012", "name": "nightjar"}]},
                       {"leaderId": "76561198000000030", "leaderName": "Ozone", "callsign": "ENFIELD", "flight": 3,
                        "members": [{"id": "76561198000000031", "name": "Pixel_Pete"}]}]},
    "none": {"role": "none", "leaderId": "", "leaderName": "", "callsign": "", "flight": 1, "members": [],
             "self": {"callsign": "COLT", "flight": 3, "number": 2},
             "pendingInvites": []},
}


def _own_callsign():
    return _SELF_CALLSIGN if _SELF_CALLSIGN and _SELF_CALLSIGN.get("callsign") else None


def _pilots_state():
    """state.pilots: SteamID -> {"d": designation, "dup": another pilot flies the same}."""
    designations = {pid: f"{c} {f}-{n}" for pid, (c, f, n) in _CALLSIGNS.items()}
    own = _own_callsign()
    if own:
        designations[_SQD_SELF] = f"{own['callsign']} {own['flight']}-{own['number']}"
    counts = {}
    for d in designations.values():
        counts[d.upper()] = counts.get(d.upper(), 0) + 1
    return {pid: {"d": d, "dup": counts[d.upper()] > 1} for pid, d in designations.items()}


def _faction_state():
    own_leader = _SQD_SELF if _SQD["role"] == "leader" else _SQD["leaderId"] if _SQD["role"] == "member" else ""
    others = [sq for sq in _FACTION_SQUADS if sq["leader"] != own_leader]
    pairs = [(sq["callsign"].upper(), sq["flight"]) for sq in others]
    own_pair = (_SQD["callsign"].upper(), _SQD["flight"]) if _SQD["role"] != "none" else None
    clashes = {pr for pr in set(pairs + ([own_pair] if own_pair else []))
               if pairs.count(pr) + (1 if pr == own_pair else 0) > 1}
    return {
        "squads": [{"leader": sq["leader"], "callsign": sq["callsign"], "flight": sq["flight"],
                    "dup": (sq["callsign"].upper(), sq["flight"]) in clashes, "members": sq["members"]}
                   for sq in others],
        "selfDup": own_pair in clashes,
    }


def _squad_state():
    # Countdown any pending mock invites toward auto-accept — see the module comment above.
    accepted = []
    for peer, left in list(_SQD["pendingSent"].items()):
        left -= 1
        if left <= 0:
            accepted.append(peer)
            del _SQD["pendingSent"][peer]
        else:
            _SQD["pendingSent"][peer] = left
    for peer in accepted:
        name = next((p["name"] for p in _SERVER_PLAYERS if p["id"] == peer), peer)
        if not any(m["id"] == peer for m in _SQD["members"]):
            # Mirrors Squad.HandleAccept: new members go to the end, so the list is join order.
            _SQD["members"].append({"id": peer, "name": name, "aircraft": _SERVER_PLAYER_AIRCRAFT.get(name, "")})

    own = _own_callsign() or {"callsign": "", "flight": 1, "number": 1}
    state = {
        "role": _SQD["role"], "self": _SQD_SELF, "selfName": _SQD_SELF_NAME,
        "selfAircraft": _SQD_SELF_AIRCRAFT if _SQD["role"] == "leader" else "FS-12 Revoker",
        "leaderId": _SQD["leaderId"], "leaderName": _SQD["leaderName"],
        # Only meaningful while role == member (the "member" scenario, or accepting an invite).
        "leaderAircraft": _SQD.get("leaderAircraft", ""),
        "callsign": _SQD["callsign"],
        "flight": _SQD["flight"],
        "me": {"callsign": own["callsign"], "flight": own["flight"], "number": own["number"],
               "favorites": _visible_favorites()},
        "callsigns": _CUSTOM_CALLSIGNS,
        "pilots": _pilots_state(),
        "members": _SQD["members"],
        "pendingInvites": _SQD["pendingInvites"],
        "pendingSent": [
            {"id": pid, "name": next((p["name"] for p in _SERVER_PLAYERS if p["id"] == pid), pid)}
            for pid in _SQD["pendingSent"]
        ],
        "noticeSeq": _SQD["noticeSeq"], "notice": _SQD["notice"],
        "faction": _faction_state(),
    }
    return json.dumps({"ready": True, "state": state}).encode("utf-8")


def _server_players():
    # Anyone already a member or pending isn't offered again — same "don't invite twice" rule
    # sqd.js applies client-side, mirrored here so the mock behaves like the real roster would once
    # a real invited player disappeared from FactionHQ's list.
    taken = {m["id"] for m in _SQD["members"]} | set(_SQD["pendingSent"])
    return json.dumps([p for p in _SERVER_PLAYERS if p["id"] not in taken]).encode("utf-8")


def _clean_int(value):
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _squad_command(env):
    global _SELF_CALLSIGN, _CUSTOM_CALLSIGNS
    cmd = env.get("cmd") or ""
    if not cmd.startswith("sqd."):
        return
    peer = str(env.get("peer") or "").strip()
    if cmd == "sqd.mock":
        scenario = _SQD_SCENARIOS.get(str(env.get("name") or ""))
        if scenario:
            _SQD["leaderAircraft"] = ""   # only the member scenario sets it
            scenario = json.loads(json.dumps(scenario))
            _SELF_CALLSIGN = scenario.pop("self")
            _SQD.update(scenario)
            _SQD["pendingSent"] = {}
        return
    if cmd == "sqd.mock-callsigns":
        _CUSTOM_CALLSIGNS = sorted({str(n).upper() for n in env.get("names") or []})
        return
    if cmd == "sqd.set-self-callsign":
        name = str(env.get("name") or "").strip()[:20]
        flight, number = _clean_int(env.get("index")), _clean_int(env.get("n"))
        if name and 1 <= flight <= 9 and 1 <= number <= 9:
            _SELF_CALLSIGN = {"callsign": name, "flight": flight, "number": number}
        return
    if cmd == "sqd.clear-self-callsign":
        _SELF_CALLSIGN = {"callsign": "", "flight": 1, "number": 1}
        return
    if cmd == "sqd.favorite-callsign":
        name = str(env.get("name") or "").strip()[:20]
        if not name:
            return
        if env.get("on"):
            listed = not _CUSTOM_CALLSIGNS or name in _CUSTOM_CALLSIGNS
            if name not in _FAVORITES and listed and len(_visible_favorites()) < 3:
                _FAVORITES.append(name)
        elif name in _FAVORITES:
            _FAVORITES.remove(name)
        return
    if cmd == "sqd.create":
        if _SQD["role"] != "none" or not _own_callsign():
            return
        name = str(env.get("name") or "").strip()[:20]
        flight = _clean_int(env.get("index"))
        if name and 1 <= flight <= 9:
            _SQD["role"] = "leader"
            _SQD["callsign"] = name
            _SQD["flight"] = flight
            _SQD["pendingInvites"] = []   # creating a squad declines the pending invites
    elif cmd == "sqd.invite":
        if _SQD["role"] != "leader":
            return
        if any(p["id"] == peer and p.get("update") for p in _SERVER_PLAYERS):
            return   # an older NOXMFD can't be invited
        if peer and peer not in _SQD["pendingSent"] and not any(m["id"] == peer for m in _SQD["members"]):
            _SQD["pendingSent"][peer] = _SQD_ACCEPT_POLLS
    elif cmd == "sqd.set-callsign":
        if _SQD["role"] == "member":
            return
        name = str(env.get("name") or "").strip()[:20]
        flight = _clean_int(env.get("index"))
        if name and 1 <= flight <= 9:
            _SQD["callsign"] = name
            _SQD["flight"] = flight
    elif cmd == "sqd.kick":
        if _SQD["role"] != "leader":
            return
        _SQD["members"] = [m for m in _SQD["members"] if m["id"] != peer]
    elif cmd in ("sqd.leave", "sqd.disband"):
        _SQD["role"] = "none"; _SQD["leaderId"] = ""; _SQD["leaderName"] = ""; _SQD["callsign"] = ""
        _SQD["flight"] = 1; _SQD["members"] = []; _SQD["pendingSent"] = {}
    elif cmd == "sqd.relinquish":
        # From OUR client's point of view, handing off leadership (auto or to a chosen member) ends
        # the same way leaving does: we're no longer in the squad. There's no second real client
        # here to become the new leader.
        _SQD["role"] = "none"; _SQD["leaderId"] = ""; _SQD["leaderName"] = ""; _SQD["callsign"] = ""
        _SQD["flight"] = 1; _SQD["members"] = []; _SQD["pendingSent"] = {}
    elif cmd in ("sqd.accept", "sqd.decline"):
        # Mirrors Squad.cs's queue: accepting joins that squad and declines the rest, declining
        # removes just the acted-on invite by leaderId (peer). Accepting needs the pilot's own
        # callsign. Only reachable from the "invited" scenarios (sqd.mock), since nothing else queues
        # an invite here.
        invite = next((i for i in _SQD["pendingInvites"] if i["leaderId"] == peer), None)
        if cmd == "sqd.accept":
            if invite and _SQD["role"] == "none" and _own_callsign():
                _SQD.update(role="member", leaderId=invite["leaderId"], leaderName=invite["leaderName"],
                            callsign=invite["callsign"], flight=invite["flight"], pendingInvites=[],
                            members=invite["members"] + [{"id": _SQD_SELF, "name": _SQD_SELF_NAME, "aircraft": ""}])
        else:
            _SQD["pendingInvites"] = [i for i in _SQD["pendingInvites"] if i["leaderId"] != peer]


# Mock of the plugin's /stat-state (SquadStatusStore.cs, docs/flight-lead-page.md): fuel percent and weapons
# as (category, name, left, full) per SteamID. Anyone not listed reports no fuel and no weapons.
_STAT = {
    _SQD_SELF: (72, [("aa", "AAM-29 Scythe", 2, 2), ("aa", "IRM-S2", 2, 4), ("", "Radar Jamming Pod", 0, 0)]),
    "76561198000000002": (64, [("aa", "AAM-36 Scimitar", 4, 4), ("aa", "IRM-S2", 1, 2),
                               ("gun", "20mm Rotary Cannon", 500, 500)]),
    "76561198000000003": (27, [("aa", "IRM-S2", 0, 2), ("ag", "AGM-68", 1, 4), ("ag", "AGR-18 Lynchpin", 6, 14),
                               ("bomb", "PAB-250", 2, 4), ("gun", "20mm Rotary Cannon", 60, 500)]),
    "76561198000000004": (11, [("aa", "IRM-S2", 2, 2), ("ag", "AGM-48", 4, 4), ("gun", "20mm Rotary Cannon", 410, 500)]),
}


def _stat_state():
    pilots = []
    if _SQD["role"] == "leader":
        for pid in [_SQD_SELF] + [m["id"] for m in _SQD["members"]]:
            fuel, weapons = _STAT.get(pid, (None, []))
            pilots.append({"id": pid, "fuel": fuel, "weapons": [
                {"cat": c, "name": n, "ammo": a, "full": f} for c, n, a, f in weapons]})
    return json.dumps({"pilots": pilots}).encode("utf-8")


# Stateful mock of the plugin's /td-state + td.* commands (issue #47, docs/target-designator.md).
# Members are keyed by SteamID (issue #107), the leader's own id included as a tag-only marker.
# _SQD's default role is "leader" with 3 members (see its own comment), so TD shows the leader's
# matrix. There's no second client to receive a designation, so the mock loops every td.designate
# back to this same browser as a pending one — the TGT page's dock then shows it, and ADD /
# REPLACE / DISMISS can be exercised here too (the leader never receives one in the real plugin).
# With several member lists sent at once, the last one wins, same as a repeat DESIGNATE replacing
# the previous one. ADD/REPLACE just close the dock: nothing is selected in-game here, and AUTO
# ACCEPT likewise just closes each designation on arrival, keeping its size in autoAccepted.
_TD = {"assignments": {}, "sent": {}, "designated": [], "autoAccept": False, "autoAccepted": 0, "autoSeq": 0}


def _td_state():
    return json.dumps({"ready": True, "state": _TD}).encode("utf-8")


def _td_set(tid, member, on):
    # Mirrors TdStore.Set: an emptied target drops out entirely.
    key = str(tid)
    members = [m for m in _TD["assignments"].get(key, []) if m != member]
    if on:
        members.append(member)
    if members:
        _TD["assignments"][key] = members
    else:
        _TD["assignments"].pop(key, None)


def _td_has(tid, member):
    return member in _TD["assignments"].get(str(tid), [])


def _td_command(env):
    cmd = env.get("cmd") or ""
    if not cmd.startswith("td."):
        return
    try:
        tid = int(env.get("id") or 0)
    except (TypeError, ValueError):
        return
    peer = str(env.get("peer") or "").strip()
    squad_ids = [_SQD_SELF] + [m["id"] for m in _SQD["members"]]
    if cmd == "td.cell" and tid and peer in squad_ids:
        _td_set(tid, peer, not _td_has(tid, peer))
    elif cmd == "td.row" and tid:
        # Mirrors TdStore.ToggleRow: every squad member (the leader too), all-or-nothing.
        full = all(_td_has(tid, m) for m in squad_ids)
        for m in squad_ids:
            _td_set(tid, m, not full)
    elif cmd == "td.column" and peer in squad_ids:
        # Mirrors TdStore.ToggleColumn over the page's own id list.
        try:
            ids = [int(i) for i in json.loads(env.get("text") or "[]")]
        except (TypeError, ValueError):
            return
        full = all(_td_has(i, peer) for i in ids)
        for i in ids:
            _td_set(i, peer, not full)
    elif cmd == "td.clear":
        _TD["assignments"] = {}
    elif cmd == "td.designate" and peer in squad_ids:
        try:
            rows = json.loads(env.get("text") or "[]")
        except ValueError:
            return
        _TD["sent"][peer] = sorted(r["id"] for r in rows if isinstance(r, dict) and "id" in r)
        _TD["designated"] = rows
        if _TD["autoAccept"]:
            _TD["autoAccepted"] = len(rows)
            _TD["autoSeq"] += 1
            _TD["designated"] = []
    elif cmd == "td.accept":
        _TD["designated"] = []
    elif cmd == "td.dismiss":
        _TD["designated"] = []
    elif cmd == "td.auto-accept":
        # Mirrors TdStore.SetAutoAccept + CommandDispatcher.TdAutoAccept: turning it on takes over
        # whatever is pending.
        on = bool(env.get("on"))
        _TD["autoAccept"] = on
        _TD["autoAccepted"] = len(_TD["designated"]) if on else 0
        if on:
            _TD["autoSeq"] += 1
            _TD["designated"] = []


# WPT showcase route (issue #38) — a real route drawn by hand in this harness (6 waypoints, a loop
# roughly SE -> N -> W -> back), captured from localStorage so the preview always has something to
# look at instead of an empty "long-press the map" state. Unlike hud/rates/keybinds above, WPT has
# no server-side mock at all — routes are pure client-side localStorage (waypoints-store.js) — so
# this is injected as a <script> that seeds the SAME key the real page reads, not a GET response.
# Seeded only when the key is still empty: a fresh harness always shows the showcase route, but
# once a session edits/adds to it (or clears it), reloading won't fight those real localStorage
# writes back — same "first-visit example, then it's yours" feel a real pilot would get in-game.
WPT_DEMO_ROUTE = {
    "version": 1,
    "activeRouteId": "r_8f68c6aa-f702-4cde-8346-9983657f4ede",
    "routes": [{
        "id": "r_8f68c6aa-f702-4cde-8346-9983657f4ede",
        "name": "RT-8DB0B",
        "nextIndex": 1,   # waypoint 1 already reached, waypoint 2 is NEXT — a more interesting default
        "waypoints": [
            {"id": "w_5ee0d36c-cd0a-4d92-b906-140a785b26be", "name": "", "x": 13299.039341351592, "z": 19932.654304620228},
            {"id": "w_5077c5ef-ed0a-494b-bf35-0fb740061c7a", "name": "", "x": 17110.641554942384, "z": 5775.264886543118},
            {"id": "w_0da486af-baf4-41ea-8532-f146030f93fe", "name": "", "x": 14478.821143745561, "z": -6067.935618675401},
            {"id": "w_edc7b708-3aee-4889-95cc-0dd0ceb0bcf0", "name": "", "x": 1092.8274529657938, "z": -15052.434463700829},
            {"id": "w_9ec17fb2-14b8-460c-b354-274f9eb32937", "name": "", "x": -4896.838732212251, "z": 3597.2052423722635},
            {"id": "w_9625bcb8-827c-42d5-9de2-48288eb57a4c", "name": "", "x": -17965.20005917049, "z": 32293.135249762665},
        ],
    }],
}


def _wpt_seed_script():
    payload = json.dumps(json.dumps(WPT_DEMO_ROUTE)).replace("</", "<\\/")
    return ("<script>\n"
            "try { if (!localStorage.getItem('noxmfd.map.waypoints')) "
            f"localStorage.setItem('noxmfd.map.waypoints', {payload}); }} catch (e) {{}}\n"
            "</script>\n")


# Stateful mock of the plugin's /layout-options + layout.* commands (LayoutStore.cs, issue #51 —
# save/load layout), one example layout per shell to start — same shape as the KEYBINDS mock below
# (a mutable Python list layout.save/rename/delete actually edit, not a static snapshot), so LOAD's
# picker rename/delete round-trips are drivable in the harness, not just swallowed. `data` is a
# JSON-encoded STRING field, matching the plugin's own wire shape (LayoutStore never parses the
# arrangement's shape, so it stores/returns it as opaque text, same as wpt.import's pasted blob) —
# the browser JSON.parses it when a picked layout is applied.
LAYOUTS = [
    {"id": "l_demo_f35", "name": "F-35 demo", "shell": "f35",
     "data": json.dumps({"cells": [{"span": 2, "ate": "right"}, {"span": 1}, {"span": 1}],
                          "pages": ["wpn", "main", "map"]})},
] + [
    # Four CLASSIC layouts: a full view, then three splits (h / v / vwr), so the LYT page shows
    # Layout 1-4 saved with a different thumbnail each and slot 5 empty (LOAD's list shows Layout
    # Preset boxes on the same first five rows, issue #90). Two of them leave a pane out of the SOI
    # rotation (`soi`, one flag per pane) so the gray panes in the thumbnails show too.
    {"id": f"l_demo_classic_{n}", "name": name, "shell": "classic",
     "data": json.dumps({"splitMode": variant is not None, **({"splitVariant": variant} if variant else {}),
                          "pages": pages, **({"soi": soi} if soi else {})})}
    for n, (name, variant, pages, soi) in enumerate([
        ("CLASSIC FULL MAP", None, ["map"], None),
        ("CENTER MAP TGT", "h", ["map", "tgt"], [True, False]),
        ("LEFT RWR AVN", "v", ["rwr", "avn"], None),
        ("RIGHT WPN", "vwr", ["hsd", "wpn"], [False, True]),
    ], start=1)
]


def _layout_options():
    return json.dumps({"layouts": LAYOUTS}).encode("utf-8")


# Unique-name dedup, mirroring LayoutStore.UniqueName (append " (2)", " (3)", ... on collision).
def _unique_layout_name(name, exclude_id):
    taken = {l["name"] for l in LAYOUTS if l["id"] != exclude_id}
    if name not in taken:
        return name
    n = 2
    while f"{name} ({n})" in taken:
        n += 1
    return f"{name} ({n})"


def _layout_command(env):
    cmd, bind = env.get("cmd", ""), env.get("bind", "")
    if cmd == "layout.save":
        name = (env.get("wname") or "").strip()
        data = env.get("text") or ""
        if not name or not data:
            return False
        try:
            json.loads(data)
        except ValueError:
            return False
        LAYOUTS.append({"id": f"l_{uuid.uuid4().hex}", "name": _unique_layout_name(name, None),
                         "shell": env.get("group", ""), "data": data})
        return True
    row = next((l for l in LAYOUTS if l["id"] == bind), None)
    if cmd == "layout.rename" and row is not None:
        name = (env.get("wname") or "").strip()
        if not name:
            return False
        row["name"] = _unique_layout_name(name, bind)
        return True
    if cmd == "layout.update" and row is not None:
        name, data = (env.get("wname") or "").strip(), env.get("text") or ""
        try:
            json.loads(data)
        except ValueError:
            return False
        if not name or not data:
            return False
        row["name"], row["data"] = _unique_layout_name(name, bind), data
        return True
    if cmd == "layout.delete" and row is not None:
        LAYOUTS.remove(row)
        return True
    return False


# Stateful mock of MasterModeStore and ScreenNames (docs/master-mode.md): the five slots, which one is
# active, and the connected screens, so the LYT page's cards, editor and naming dialog and each shell's
# own layout loading are drivable here. HUD/TGT/combat are stored but have no game to apply them to.
MASTER_MODES = [
    {"name": "A/A", "screens": {"LEFT": "l_demo_classic_2", "MFD-1": "l_demo_classic_3", "TABLET": "l_demo_f35"},
     "hud": 1, "tgt": 0, "combat": "aa"},
    {"name": "STRIKE", "screens": {"LEFT": "l_demo_classic_4", "MFD-1": "l_demo_classic_1", "TABLET": "l_deleted"},
     "hud": 0, "tgt": 2, "combat": "ag"},
] + [{"name": "", "screens": {}, "hud": 0, "tgt": 0, "combat": ""} for _ in range(3)]
MASTER_MODE_STATE = {"active": 0, "stamp": ""}
SCREENS = {}   # cid -> {name, view, seen}
SCREEN_TIMEOUT_S = 5   # no poll for this long = disconnected (a background tab polls once a second)


def _master_mode_state():
    return json.dumps({**MASTER_MODE_STATE, "modes": MASTER_MODES}).encode("utf-8")


def _live_screens():
    now = time.monotonic()
    return {cid: s for cid, s in list(SCREENS.items()) if now - s["seen"] < SCREEN_TIMEOUT_S}


def _screens_state():
    return json.dumps({"screens": [{"cid": cid, "name": s["name"], "view": s["view"]}
                                   for cid, s in _live_screens().items()]}).encode("utf-8")


def _screen_seen(cid):
    if cid in SCREENS:
        SCREENS[cid]["seen"] = time.monotonic()


def _clean_name(raw, limit):
    return "".join(c for c in raw or "" if ord(c) < 0x10000
                   and (unicodedata.category(c)[0] in "LPS" or unicodedata.category(c) == "Nd")).upper()[:limit]


def _next_screen_name(connected):
    n = 1
    while f"MFD-{n}" in connected or any(f"MFD-{n}" in m["screens"] for m in MASTER_MODES):
        n += 1
    return f"MFD-{n}"


def _master_mode_command(env):
    cmd, index = env.get("cmd", ""), env.get("index", 0)
    if cmd in ("screen.name", "screen.rename"):
        cid, name = env.get("cid", ""), _clean_name(env.get("wname"), 12)
        others = {s["name"] for c, s in _live_screens().items() if c != cid}
        mine = SCREENS.get(cid)
        if cmd == "screen.name":
            SCREENS[cid] = {"name": name or (mine and mine["name"]) or _next_screen_name(others),
                            "view": "f35" if env.get("group") == "f35" else "classic", "seen": time.monotonic()}
        elif mine and name:
            old, mine["name"] = mine["name"], name
            for m in MASTER_MODES:
                if old not in others and old in m["screens"] and name not in m["screens"]:
                    m["screens"][name] = m["screens"].pop(old)
        return True
    if not cmd.startswith("master-mode.") or not 1 <= index <= 5:
        return False
    if cmd == "master-mode.save":
        name = _clean_name(env.get("wname"), 24)
        try:
            data = json.loads(env.get("text") or "")
        except ValueError:
            return False
        if name:
            MASTER_MODES[index - 1] = {"name": name, "screens": data.get("screens", {}), "hud": data.get("hud", 0),
                                       "tgt": data.get("tgt", 0), "combat": data.get("combat", "")}
        return bool(name)
    if cmd == "master-mode.clear":
        MASTER_MODES[index - 1] = {"name": "", "screens": {}, "hud": 0, "tgt": 0, "combat": ""}
        if MASTER_MODE_STATE["active"] == index:
            MASTER_MODE_STATE["active"] = 0
        return True
    if cmd == "master-mode.load" and MASTER_MODES[index - 1]["name"]:
        MASTER_MODE_STATE.update(active=index, stamp=str(time.time_ns() // 1_000_000))
        return True
    return False


# Stateful mock of HudPresetStore (issue #50 follow-up) — 5 fixed numbered slots, so the SAVE/LOAD/
# rename/delete round-trip and the bottom "PRESET N: name" label are drivable in the harness, same
# reasoning as LAYOUTS above. Unlike LayoutStore, there's no data blob from the browser to store:
# the real plugin captures categories/vehicles/buildings straight from the live HUDOptions
# singleton, which this harness has no stateful equivalent of (hud.set/hud.mode are unmocked — see
# _hud_options above) — so "save" here just tags the slot as having data, without real filter
# values behind it. The name/current-slot/list machinery this feature actually adds — the part
# testable without the game — is fully exercised regardless.
PRESETS = [{"index": i, "name": "", "hasData": False} for i in range(1, 6)]
PRESET_STATE = {"current": 1}


def _hud_presets_options():
    return json.dumps({"current": PRESET_STATE["current"], "presets": PRESETS}).encode("utf-8")


def _preset_command(env):
    cmd = env.get("cmd", "")
    if cmd == "preset.save":
        name = (env.get("wname") or "").strip()
        if not name:
            return False
        index = env.get("index", 0)
        if index and not 1 <= index <= 5:
            return False
        if index:
            PRESET_STATE["current"] = index
        slot = PRESETS[PRESET_STATE["current"] - 1]
        slot["name"], slot["hasData"] = name, True
        return True
    index = env.get("index", 0)
    slot = PRESETS[index - 1] if 1 <= index <= 5 else None
    if cmd == "preset.rename" and slot is not None:
        name = (env.get("wname") or "").strip()
        if not name:
            return False
        slot["name"] = name
        return True
    if cmd == "preset.delete" and slot is not None:
        slot["name"], slot["hasData"] = "", False
        return True
    if cmd == "preset.load" and slot is not None:
        PRESET_STATE["current"] = index
        return True
    return False


# Stateful mock of TgtPresetStore (issue #78) — same shape as PRESETS/PRESET_STATE above, applied to
# TargetListSelector's filters instead of HUDOptions'. The bottom "PRESET N: name" label on the TGT
# page rides the static `tgt` block in preview-mock.js (a client-side mock, unlike /hud-options),
# which this harness has no way to update from a server-side command — so, like every other tgt.*
# write command here, SAVE/LOAD/rename/delete round-trip against this state and are verifiable via
# the LOAD list they drive, but won't visibly move the page's own preset label; that path is only
# testable in game.
TGT_PRESETS = [{"index": i, "name": "", "hasData": False} for i in range(1, 6)]
TGT_PRESET_STATE = {"current": 1}

# Mock of TargetSort.cs's shared TGT column sort — tgt.sort sets it; preview-mock.js reads it back
# off /__preview-push and re-sorts its own mock target list the same way the plugin would.
TGT_SORT = {"key": "", "dir": 1}


def _tgt_sort_command(env):
    if env.get("cmd") != "tgt.sort" or env.get("key", "") not in ("", "n", "src", "r"):
        return False
    TGT_SORT["key"] = env.get("key", "")
    TGT_SORT["dir"] = -1 if (env.get("index") or 1) < 0 else 1
    return True


def _tgt_presets_options():
    return json.dumps({"current": TGT_PRESET_STATE["current"], "presets": TGT_PRESETS}).encode("utf-8")


def _tgt_preset_command(env):
    cmd = env.get("cmd", "")
    if cmd == "tgt-preset.save":
        name = (env.get("wname") or "").strip()
        if not name:
            return False
        index = env.get("index", 0)
        if index and not 1 <= index <= 5:
            return False
        if index:
            TGT_PRESET_STATE["current"] = index
        slot = TGT_PRESETS[TGT_PRESET_STATE["current"] - 1]
        slot["name"], slot["hasData"] = name, True
        return True
    index = env.get("index", 0)
    slot = TGT_PRESETS[index - 1] if 1 <= index <= 5 else None
    if cmd == "tgt-preset.rename" and slot is not None:
        name = (env.get("wname") or "").strip()
        if not name:
            return False
        slot["name"] = name
        return True
    if cmd == "tgt-preset.delete" and slot is not None:
        slot["name"], slot["hasData"] = "", False
        return True
    if cmd == "tgt-preset.load" and slot is not None:
        TGT_PRESET_STATE["current"] = index
        return True
    return False


# Stateful mock of SoiFocus's per-surface include/exclude set (issue #58) — cid -> set of excluded
# pane indices. There's no ring/cycle simulation in this harness (SOI focus itself is unmocked,
# same pre-existing gap /soi-instances has here), but the LOAD LAYOUT checkboxes' own fetch/set
# round-trip — what this feature actually adds on the wire — is fully exercisable without one.
SOI_EXCLUDED = {}


def _soi_excluded_json(cid):
    return json.dumps({"excluded": sorted(SOI_EXCLUDED.get(cid, set()))}).encode("utf-8")


def _soi_command(env):
    if env.get("cmd") != "soi.include":
        return False
    cid = env.get("cid") or ""
    if not cid:
        return False
    panes = SOI_EXCLUDED.setdefault(cid, set())
    if env.get("on"):
        panes.discard(env.get("n", 0))
    else:
        panes.add(env.get("n", 0))
    return True


# Built from the plugin's real keybind registry (src/plugin/Input/Keybinds.cs) via
# keybinds_source.py, so this preview can never drift from it the way a hand-maintained copy of
# the bind list did. Adding a keybind is still just adding one Def()/DefFree()/DefKeyOnly()/
# AddAxis() call in Keybinds.cs; nothing here needs to change to pick it up.
#
# Stateful mock of the plugin's /keybinds-config + keybind.* commands, so the /keybinds page's
# whole flow (render, keyboard set, joystick arm-capture) is drivable in the harness. Arming a
# joystick capture "captures" a fake button ~1.5s later (simulated on the next poll after the
# deadline — no threads).
keybinds_source.self_check(REPO)
KEYBINDS, _KEYBIND_NOTES = keybinds_source.load_keybinds(REPO)
# Seed already-bound examples so the preview shows what a bound row looks like: keys, joystick
# buttons per device ("J1" = stick, "J2" = throttle, "J3" = a pad), chords (stored "LeftShift+S" form), an
# inverted axis, and a mix of unbound rows so the unset state shows too.
# Each button number is used once per stick, as a real setup would have it.
_KEYBIND_SEEDS = {
    # 01 Systems
    "power-on": {"key": "P"}, "power-off": {"key": "LeftShift+P"},
    "radar-on": {"key": "R"}, "radar-off": {"key": "LeftShift+R"},
    "engine-on": {"key": "E", "joy": [{"d": 2, "b": 11}]},
    "master-arms-on": {"key": "M", "joy": [{"d": 2, "b": 12}]},
    "gear-up": {"key": "LeftShift+G", "joy": [{"d": 1, "b": 14}]},
    "gear-down": {"key": "G", "joy": [{"d": 1, "b": 15}, {"d": 3, "b": 2}]},
    # 02 Combat
    "combat-mode-aa": {"key": "Alpha1", "joy": [{"d": 1, "b": 9}]}, "combat-mode-ag": {"key": "Alpha2", "joy": [{"d": 1, "b": 10}]},
    "cycle-guns": {"joy": [{"d": 1, "b": 5}]}, "cycle-missiles": {"joy": [{"d": 1, "b": 6}]},
    "gun-trigger": {"joy": [{"d": 1, "b": 1}]}, "weapon-release": {"key": "Space", "joy": [{"d": 1, "b": 2}]},
    "weapon-release-single": {"joy": [{"d": 1, "b": 3}]},
    "flares": {"key": "F", "joy": [{"d": 1, "b": 4}, {"d": 2, "b": 21}, {"d": 3, "b": 0}]}, "jammer": {"key": "J", "joy": [{"d": 2, "b": 3}]},
    # 03 Sensors
    "tgt-next": {"key": "RightBracket", "joy": [{"d": 2, "b": 7}]}, "tgt-prev": {"key": "LeftBracket", "joy": [{"d": 2, "b": 8}]},
    "tgp-manual-toggle": {"key": "T", "joy": [{"d": 2, "b": 9}]}, "tgp-point-track": {"joy": [{"d": 2, "b": 10}]},
    "tgp-manual-ir-toggle": {"key": "I"}, "tgp-fullscreen-toggle": {"key": "F9"},
    # 04 Display control
    "soi-next": {"key": "Tab", "joy": [{"d": 2, "b": 5}]}, "soi-prev": {"key": "LeftShift+Tab", "joy": [{"d": 2, "b": 6}]},
    "soi-nav-up": {"joy": [{"d": 2, "b": 16}]}, "soi-nav-down": {"joy": [{"d": 2, "b": 17}]},
    "soi-select": {"joy": [{"d": 2, "b": 18}]},
    "cursor-up": {"key": "UpArrow"}, "cursor-down": {"key": "DownArrow"},
    "cursor-left": {"key": "LeftArrow"}, "cursor-right": {"key": "RightArrow"},
    "cursor-select": {"key": "Return", "joy": [{"d": 2, "b": 1}]},
    "cursor-deselect": {"key": "Backspace", "joy": [{"d": 2, "b": 2}]},
    "cursor-zoom-in": {"key": "Equals"}, "cursor-zoom-out": {"key": "Minus"},
    "cursor-axis-h": {"axis": [{"d": 2, "a": 3, "inv": False}]}, "cursor-axis-v": {"axis": [{"d": 2, "a": 4, "inv": True}]},
    # 05 Navigation
    "map-follow": {"key": "L"}, "map-waypoint-next": {"key": "Period"}, "map-waypoint-prev": {"key": "Comma"},
    # 06 MFD setup
    "layout-save": {"key": "LeftShift+S"}, "layout-load": {"key": "LeftShift+L"},
    "layout-preset-1": {"key": "F1"}, "layout-preset-2": {"joy": [{"d": 1, "b": 7}]},
    "layout-preset-3": {"key": "LeftControl+Alpha3"},
    "hud-preset-1": {"joy": [{"d": 2, "b": 19}]}, "hud-preset-2": {"joy": [{"d": 2, "b": 20}]},
    "tgt-preset-1": {"key": "F5"}, "tgt-preset-2": {"key": "F6"},
    "units-toggle": {"key": "U"},
}
for _b in KEYBINDS:
    _b.update(_KEYBIND_SEEDS.get(_b["id"], {}))

# InputLayerStore mock (docs/input-layers.md). `key` = the connected device a known one is
# on, `asks` = the one it drives without having been recognized. GET /__devices?set=<case> replugs:
# normal = stick and throttle, all = the pad too, new = an unknown stick instead of the known one,
# many = three more controllers, asks = the stick's binds running on an unrecognized stick, none = a
# first run with no controller.
_KB_DEVICE_NAMES = {"stick": "RIGHT VPC Stick MT-50CM3", "throttle": "LEFT VPC MongoosT-50CM3", "pad": "XInput Gamepad 1",
                    "other": "T.16000M", "pedals": "Rudder Pedals", "box": "Button Box", "panel": "Side Panel"}
KB_DEVICES, KB_NEW_DEVICES = [], []


def _kb_profile(key, name):
    return {"id": "p%d" % (len(KB_DEVICES) + 1), "name": name, "device": _KB_DEVICE_NAMES[key], "home": key}


def _kb_connect(keys):
    """Mirrors InputDevices.Match: each known device is live when connected."""
    for d in KB_DEVICES:
        d.pop("key", None)
        d.pop("asks", None)
        d["on"] = d["home"] in keys
        if d["on"]:
            d["key"] = d["home"]
            if d.pop("untilConnected", None):
                d.pop("hidden")
    KB_NEW_DEVICES[:] = [{"key": k, "name": _KB_DEVICE_NAMES[k]} for k in keys if k not in [d["home"] for d in KB_DEVICES]]


# GET /keybinds-pressed: the latest presses the plugin saw, each numbered. Made with /__pressed.
KB_PRESSED = {"seq": 0, "on": {}}


def _kb_devices(query=""):
    case = urllib.parse.parse_qs(query).get("set", ["normal"])[0]
    if case == "none":
        KB_DEVICES.clear()
        _kb_each_layer(lambda: [_kb_set_sources(b, []) for b in KEYBINDS if "joy" in b or "axis" in b])
    if case == "many":
        for k in ("pedals", "box", "panel"):
            if k not in [d["home"] for d in KB_DEVICES]:
                KB_DEVICES.append(_kb_profile(k, _KB_DEVICE_NAMES[k]))
    _kb_connect({"all": ["stick", "throttle", "pad"], "many": ["stick", "throttle", "pad", "pedals", "box", "panel"], "new": ["other", "throttle"], "asks": ["other", "throttle"], "none": []}
                .get(case, ["stick", "throttle"]))
    if case == "asks" and KB_DEVICES:
        KB_DEVICES[0].update(on=True, asks={"key": "other", "name": _KB_DEVICE_NAMES["other"]})
    return json.dumps({"devices": KB_DEVICES, "newDevices": KB_NEW_DEVICES}).encode("utf-8")


for _k, _n in (("stick", "RIGHT VPC Stick MT-50CM3"), ("throttle", "Throttle"), ("pad", "Xbox pad")):
    KB_DEVICES.append(_kb_profile(_k, _n))
_kb_connect(["stick", "throttle"])


# Input layers: each is a whole set of binds, for the keyboard and every device. KEYBINDS holds the
# values of the layer the game uses; the others wait in KB_LAYERS and are swapped in to be edited.
KB_LOCK = threading.RLock()


def _kb_values():
    return {b["id"]: copy.deepcopy({k: b[k] for k in ("key", "joy", "axis") if k in b}) for b in KEYBINDS}


def _kb_load(values):
    for b in KEYBINDS:
        for k, empty in (("key", ""), ("joy", []), ("axis", [])):
            if k in b:
                b[k] = copy.deepcopy(values.get(b["id"], {}).get(k, empty))


@contextlib.contextmanager
def _kb_in_layer(lid):
    layer = next((l for l in KB_LAYERS if l["id"] == lid), None)
    if layer is None or lid == KB_STATE["layer"]:
        yield
        return
    game = _kb_values()
    _kb_load(layer["binds"])
    try:
        yield
    finally:
        layer["binds"] = _kb_values()
        _kb_load(game)


def _kb_each_layer(change):
    for l in KB_LAYERS:
        with _kb_in_layer(l["id"]):
            change()


KB_LAYERS = [{"id": "default", "name": "DEFAULT", "binds": {}}, {"id": "heli", "name": "HELICOPTER", "binds": _kb_values()}]
KB_LAYERS[1]["binds"].update({
    "gear-up": {"key": "LeftShift+G", "joy": [{"d": 2, "b": 30}]}, "gear-down": {"key": "G", "joy": [{"d": 2, "b": 31}]},
    "cycle-guns": {"key": "Alpha3", "joy": []}, "gun-trigger": {"key": "", "joy": [{"d": 1, "b": 2}]},
    "weapon-release": {"key": "Space", "joy": [{"d": 1, "b": 1}]}})


def _kb_sources(b):
    return b["joy"] if "joy" in b else b.get("axis", [])


def _kb_set_sources(b, sources):
    b["joy" if "joy" in b else "axis"] = sources


def _kb_live(d):
    return d == 0 or KB_DEVICES[d - 1]["on"]


def _kb_uses(d, button):
    return lambda o: any(x["d"] == d and x["b"] == button for x in o.get("joy", []))


# The place of the device whose cell is listening, creating its profile if it is new.
def _kb_press_device():
    group = KB_STATE["capturingDevice"]
    n = next((n for n in KB_NEW_DEVICES if n["key"] == group), None)
    if n is not None:
        KB_NEW_DEVICES.remove(n)
        KB_DEVICES.append(dict(_kb_profile(n["key"], n["name"]), on=True, key=n["key"]))
        return len(KB_DEVICES)
    return next((i + 1 for i, d in enumerate(KB_DEVICES) if d["id"] == group), 1)


# Mirrors InputLayerStore's device commands.
def _kb_device_command(cmd, env):
    if cmd == "inputdevice.hide":
        n = next((n for n in KB_NEW_DEVICES if n["key"] == env.get("group")), None)
        if n is not None:
            KB_NEW_DEVICES.remove(n)
            KB_DEVICES.append(dict(_kb_profile(n["key"], n["name"]), on=True, key=n["key"]))
            env = dict(env, group=KB_DEVICES[-1]["id"])
    i = next((i for i, d in enumerate(KB_DEVICES) if d["id"] == env.get("group")), None)
    if cmd == "inputdevice.import":
        for p in json.loads(env.get("text") or "[]"):
            i = next((i for i, d in enumerate(KB_DEVICES) if d["name"] == p["name"]), None)
            if i is None:
                KB_DEVICES.append({"id": "p%d" % (len(KB_DEVICES) + 1), "name": p["name"], "device": p["device"]["name"],
                                   "home": p["device"]["guid"], "on": False})
                i = len(KB_DEVICES) - 1
            for b in KEYBINDS:
                if "joy" in b or "axis" in b:
                    e = p["binds"].get(b["id"])
                    mine = [] if e is None else [{"d": i + 1, "b": e["joy"]}] if "joy" in e else [{"d": i + 1, "a": e["axis"], "inv": bool(e.get("invert"))}]
                    _kb_set_sources(b, [x for x in _kb_sources(b) if x["d"] != i + 1] + mine)
        return
    if i is None:
        return
    d, place = KB_DEVICES[i], i + 1
    if cmd == "inputdevice.rename":
        d["name"] = env.get("wname", "").strip()[:32]
    elif cmd == "inputdevice.release":
        d.pop("asks", None)
        d["on"] = False
    elif cmd == "inputdevice.assign":
        key, copying = env.get("text"), bool(env.get("on"))
        own = next((n for n, o in enumerate(KB_DEVICES) if o.get("key") == key), None)
        if not copying and own is None:
            d.pop("asks", None)
            d.update(home=key, key=key, device=_KB_DEVICE_NAMES[key], on=True)
            KB_NEW_DEVICES[:] = [n for n in KB_NEW_DEVICES if n["key"] != key]
            return
        if own is None:
            KB_DEVICES.append(dict(_kb_profile(key, _KB_DEVICE_NAMES[key]), on=True, key=key))
            KB_NEW_DEVICES[:] = [n for n in KB_NEW_DEVICES if n["key"] != key]
            own = len(KB_DEVICES) - 1
        def fill():
            for b in KEYBINDS:
                mine = [x for x in _kb_sources(b) if x["d"] == place]
                if mine and not any(x["d"] == own + 1 for x in _kb_sources(b)):
                    _kb_sources(b).append(dict(mine[0], d=own + 1))
        fill() if copying else _kb_each_layer(fill)
        if d.pop("asks", None):
            d["on"] = False
        if not copying:
            _kb_delete_profile(i)
    elif cmd == "inputdevice.hide":
        d.pop("hidden", None)
        d.pop("untilConnected", None)
        if env.get("on"):
            d.update(hidden=True, untilConnected=not d["on"])
    elif cmd == "inputdevice.reset":
        def clear():
            for b in KEYBINDS:
                if "joy" in b or "axis" in b:
                    _kb_set_sources(b, [x for x in _kb_sources(b) if x["d"] != place])
        if env.get("on"):
            _kb_each_layer(clear)
        else:
            with _kb_in_layer(env.get("layer")):
                clear()


def _kb_delete_profile(i):
    d = KB_DEVICES.pop(i)
    if d.get("key"):
        KB_NEW_DEVICES.append({"key": d["key"], "name": d["device"]})
    def drop():
        for b in KEYBINDS:
            if "joy" in b or "axis" in b:
                _kb_set_sources(b, [dict(x, d=x["d"] - (x["d"] > i + 1)) for x in _kb_sources(b) if x["d"] != i + 1])
    _kb_each_layer(drop)


KB_STATE = {"conflict": None, "ask": False, "lastPress": {"seq": 0, "label": "", "binds": []}, "capturing": None, "capturingKind": None, "capturingDevice": "", "capturingLayer": "", "armed_at": 0.0, "bgInput": False,
            "rejected": {"seq": 0, "bind": "", "by": ""},
            "radarOnOnStart": True, "engineOnOnStart": True, "masterArmsOnOnStart": True,
            "powerOnOnStart": True, "hudFiltersOnCombatMode": False, "battleDamage": False,
            "layer": "default"}  # the input layer the game uses, one of KB_LAYERS

# Battle damage (docs/battle-damage.md): the per-system status BattleDamage.cs pushes as the
# "sysdmg" SSE event. No game to shoot at, so GET /__sysdmg?radar=fail&tgp=ok&laser=fail sets it;
# "on" follows the SET page's BATTLE DAMAGE toggle like the plugin's.
SYSDMG = {"radar": "ok", "tgp": "ok", "laser": "ok"}


def _sysdmg(query=""):
    for k, v in urllib.parse.parse_qs(query).items():
        if k in SYSDMG and v[0] in ("ok", "fail", "none"):
            SYSDMG[k] = v[0]
    return json.dumps(dict(on=KB_STATE["battleDamage"], **SYSDMG)).encode("utf-8")


def _keybinds_config():
    with KB_LOCK:
        with _kb_in_layer(KB_STATE["capturingLayer"]):
            _kb_finish_capture()
        return _kb_config_json()


def _kb_finish_capture():
    # simulate the plugin capturing a stick button/axis 1.5s after arming
    if KB_STATE["capturing"] and time.monotonic() - KB_STATE["armed_at"] > 1.5:
        if KB_STATE["capturing"] == "__search__":   # the KEY page's search-by-press probe
            KB_STATE["lastPress"] = {"seq": KB_STATE["lastPress"]["seq"] + 1, "label": "J2 B11",
                                     "binds": [b["id"] for b in KEYBINDS if _kb_live(2) and _kb_uses(2, 11)(b)]}
        for b in KEYBINDS:
            if b["id"] == KB_STATE["capturing"]:
                d = _kb_press_device()
                if KB_STATE["capturingKind"] == "axis":
                    b["axis"] = [x for x in b["axis"] if x["d"] != d] + [{"d": d, "a": 3, "inv": False}]
                elif not _kb_taken(b, _kb_uses(d, 5)):
                    # it always presses button 5, which Cycle Guns uses on J1 in the seeds
                    others = [o for o in KEYBINDS if o is not b and _kb_uses(d, 5)(o)]
                    if KB_STATE["ask"] and others:
                        KB_STATE["conflict"] = {"bind": b["id"], "label": b["label"], "kind": "joy", "key": "", "layer": KB_STATE["capturingLayer"],
                                                "button": "J%d B5" % d, "d": d, "with": [o["label"] for o in others]}
                    else:
                        b["joy"] = [x for x in b["joy"] if x["d"] != d] + [{"d": d, "b": 5}]
        KB_STATE["capturing"] = None
        KB_STATE["capturingKind"] = None


def _kb_layers_json():
    out = []
    for l in KB_LAYERS:
        binds = _kb_values() if l["id"] == KB_STATE["layer"] else l["binds"]
        out.append(dict({"id": l["id"], "name": l["name"]},
                        **{name: {i: b[k] for i, b in binds.items() if b.get(k)} for name, k in (("keys", "key"), ("joy", "joy"), ("axis", "axis"))}))
    return out


def _kb_config_json():
    return json.dumps({"binds": KEYBINDS, "notes": _KEYBIND_NOTES,
                       "capturingDevice": KB_STATE["capturingDevice"],
                       "capturing": KB_STATE["capturing"],
                       "capturingKind": KB_STATE["capturingKind"],
                       "rejected": KB_STATE["rejected"],
                       "lastPress": KB_STATE["lastPress"],
                       "conflict": KB_STATE["conflict"],
                       "bgInput": KB_STATE["bgInput"],
                       "radarOnOnStart": KB_STATE["radarOnOnStart"],
                       "engineOnOnStart": KB_STATE["engineOnOnStart"],
                       "masterArmsOnOnStart": KB_STATE["masterArmsOnOnStart"],
                       "powerOnOnStart": KB_STATE["powerOnOnStart"],
                       "hudFiltersOnCombatMode": KB_STATE["hudFiltersOnCombatMode"],
                       "battleDamage": KB_STATE["battleDamage"],
                       "devices": KB_DEVICES, "newDevices": KB_NEW_DEVICES,
                       "layer": KB_STATE["layer"], "layers": _kb_layers_json()}).encode("utf-8")


# Mirrors KeybindConflict.cs: a key/button already used by another bind is refused when a Layout
# Preset slot is on either side, and the refusal is named in the config's `rejected`.
def _kb_taken(row, uses):
    slot = row["id"].startswith("layout-preset-")
    other = next((o for o in KEYBINDS if o is not row
                  and (slot or o["id"].startswith("layout-preset-")) and uses(o)), None)
    if other is None:
        return False
    r = KB_STATE["rejected"]
    KB_STATE["rejected"] = {"seq": r["seq"] + 1, "bind": row["id"], "by": other["label"]}
    return True


# One input layer as a file: every bind's key by id, plus each device's binds.
def _keybinds_export(query=""):
    lid = urllib.parse.parse_qs(query).get("layer", [KB_STATE["layer"]])[0]
    with KB_LOCK, _kb_in_layer(lid):
        return _kb_export_json(next((l["name"] for l in KB_LAYERS if l["id"] == lid), "DEFAULT"))


def _kb_export_json(name):
    profiles = []
    for i, d in enumerate(KB_DEVICES):
        binds = {}
        for b in KEYBINDS:
            for x in _kb_sources(b):
                if x["d"] == i + 1:
                    binds[b["id"]] = {"joy": x["b"]} if "b" in x else dict({"axis": x["a"]}, **({"invert": True} if x["inv"] else {}))
        profiles.append({"name": d["name"], "device": {"guid": d["home"], "hw": "", "name": d["device"]}, "binds": binds})
    return json.dumps({"format": "noxmfd-keybinds", "version": 2, "layer": name,
                       "binds": {b["id"]: {"key": b["key"]} if b["key"] else {} for b in KEYBINDS if "key" in b},
                       "profiles": profiles}, indent=2).encode("utf-8")


# Mirrors Keybinds.Import for the keyboard keys: a named bind gets exactly the file's key. A version 1
# file's joystick binds are not simulated (InputLayerStore.Import, covered in tools/tests).
def _keybinds_import(text):
    try:
        f = json.loads(text)
    except ValueError:
        return
    if not isinstance(f, dict) or f.get("format") != "noxmfd-keybinds" or not isinstance(f.get("binds"), dict):
        return
    for b in KEYBINDS:
        e = f["binds"].get(b["id"])
        if isinstance(e, dict) and "key" in b:
            b["key"] = e.get("key", "")


# The input layer commands. create copies the layer named by `text`, or starts empty.
def _kb_layer_command(cmd, env):
    lid, name = env.get("group", ""), env.get("wname", "").strip()[:32]
    layer = next((l for l in KB_LAYERS if l["id"] == lid), None)
    if cmd == "inputlayer.create" and layer is None and len(KB_LAYERS) < 8:
        binds = {}
        with _kb_in_layer(env.get("text")):
            if env.get("text"):
                binds = _kb_values()
        KB_LAYERS.append({"id": lid, "name": name, "binds": binds})
    elif cmd == "inputlayer.rename" and layer is not None:
        layer["name"] = name
    elif cmd == "inputlayer.select" and layer is not None and lid != KB_STATE["layer"]:
        next(l for l in KB_LAYERS if l["id"] == KB_STATE["layer"])["binds"] = _kb_values()
        _kb_load(layer["binds"])
        KB_STATE["layer"] = lid
    elif cmd == "inputlayer.delete" and layer is not None and len(KB_LAYERS) > 1:
        if lid == KB_STATE["layer"]:
            _kb_layer_command("inputlayer.select", {"group": next(l["id"] for l in KB_LAYERS if l is not layer)})
        KB_LAYERS.remove(layer)


# Whether a source's device is the profile a command names, or with none named a connected one.
def _kb_named(d, group):
    return _kb_live(d) if not group else group == ("any" if d == 0 else KB_DEVICES[d - 1]["id"])


def _keybinds_command(env):
    with KB_LOCK:
        if env.get("cmd", "").startswith("inputlayer."):
            _kb_layer_command(env["cmd"], env)
            return True
        layer = (KB_STATE["conflict"] or {}).get("layer") if env.get("cmd") == "keybind.resolve" else env.get("layer")
        with _kb_in_layer(layer):
            return _kb_edit_command(env)


def _kb_edit_command(env):
    cmd, bind = env.get("cmd", ""), env.get("bind", "")
    row = next((b for b in KEYBINDS if b["id"] == bind), None)
    if cmd == "keybind.set-key" and row is not None:
        key = env.get("key", "")
        if key in ("", "None"):
            row["key"] = ""
        elif not _kb_taken(row, lambda o: o.get("key") == key):
            others = [o for o in KEYBINDS if o is not row and o.get("key") == key]
            if env.get("on") and others:
                KB_STATE["conflict"] = {"bind": row["id"], "label": row["label"], "kind": "key", "key": key, "layer": env.get("layer"),
                                        "button": "", "with": [o["label"] for o in others]}
            else:
                row["key"] = key
    elif cmd == "keybind.resolve" and KB_STATE["conflict"]:
        c, KB_STATE["conflict"] = KB_STATE["conflict"], None
        target = next((b for b in KEYBINDS if b["id"] == c["bind"]), None)
        if target is not None and env.get("group") in ("keep", "replace"):
            if env.get("group") == "replace":
                for o in KEYBINDS:
                    if o is target or o["label"] not in c["with"]:
                        continue
                    if c["kind"] == "key":
                        o["key"] = ""
                    else:
                        o["joy"] = [x for x in o.get("joy", []) if x["d"] != c["d"] or x["b"] != 5]
            if c["kind"] == "key":
                target["key"] = c["key"]
            else:
                target["joy"] = [x for x in target["joy"] if x["d"] != c["d"]] + [{"d": c["d"], "b": 5}]
    elif cmd == "keybind.arm-joy" and (row is not None or bind == "__search__"):
        KB_STATE.update(capturing=bind, capturingKind="joy", capturingDevice=env.get("group", ""), capturingLayer=env.get("layer", ""), armed_at=time.monotonic(), ask=bool(env.get("on")))
    elif cmd == "keybind.cancel-joy":
        KB_STATE["capturing"] = None
        KB_STATE["capturingKind"] = None
    elif cmd in ("keybind.clear-joy", "keybind.clear-axis") and row is not None:
        _kb_set_sources(row, [x for x in _kb_sources(row) if not _kb_named(x["d"], env.get("group"))])
    elif cmd == "keybind.arm-axis" and row is not None:
        KB_STATE.update(capturing=bind, capturingKind="axis", capturingDevice=env.get("group", ""), capturingLayer=env.get("layer", ""), armed_at=time.monotonic())
    elif cmd == "keybind.cancel-axis":
        KB_STATE["capturing"] = None
        KB_STATE["capturingKind"] = None
    elif cmd == "keybind.set-axis-invert" and row is not None:
        for x in row["axis"]:
            if _kb_named(x["d"], env.get("group")):
                x["inv"] = bool(env.get("on", False))
    elif cmd.startswith("inputdevice."):
        _kb_device_command(cmd, env)
    elif cmd == "keybind.import":
        _keybinds_import(env.get("text", ""))
    elif cmd == "keybind.set-bg-input":
        KB_STATE["bgInput"] = bool(env.get("on", False))
    elif cmd == "keybind.set-radar-on-start":
        KB_STATE["radarOnOnStart"] = bool(env.get("on", False))
    elif cmd == "keybind.set-engine-on-start":
        KB_STATE["engineOnOnStart"] = bool(env.get("on", False))
    elif cmd == "keybind.set-master-arms-on-start":
        KB_STATE["masterArmsOnOnStart"] = bool(env.get("on", False))
    elif cmd == "keybind.set-power-on-start":
        KB_STATE["powerOnOnStart"] = bool(env.get("on", False))
    elif cmd == "keybind.set-hud-filters-on-combat-mode":
        KB_STATE["hudFiltersOnCombatMode"] = bool(env.get("on", False))
    elif cmd == "keybind.set-battle-damage":
        KB_STATE["battleDamage"] = bool(env.get("on", False))
    else:
        return False
    return True


class H(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        # /command mock: keybind.* and layout.* commands mutate their own mock state; everything
        # else is swallowed with 204, mirroring the plugin's fire-and-forget contract.
        if self.path.split('?', 1)[0] == '/command':
            try:
                n = int(self.headers.get('Content-Length') or 0)
                env = json.loads(self.rfile.read(n) or b'{}')
            except (ValueError, OSError):
                env = {}
            _keybinds_command(env)
            _squad_command(env)
            _td_command(env)
            _layout_command(env)
            _master_mode_command(env)
            _preset_command(env)
            _tgt_preset_command(env)
            _tgt_sort_command(env)
            _soi_command(env)
            _theme_command(env)
            self.send_response(204)
            self.end_headers()
            return
        self.send_error(404)

    # Resolves a manifest key to a captured asset file and serves it; otherwise falls back to
    # `fallback` bytes (served as image/svg+xml, the shape every placeholder here uses) or, with
    # no fallback, a 404 carrying `not_found`. `mime=None` derives
    # the content type from the resolved file's extension (only /map needs this — it can resolve
    # to either a captured .jpg or a dropped-in .png).
    def _serve_captured(self, key, mime=None, fallback=None, not_found=None):
        ref = _asset_ref(key)
        if ref:
            fp = _preview_asset_path(ref)
            if fp and fp.exists():
                return self._file(fp, mime or _mime(str(fp)))
        if fallback is not None:
            return self._send(fallback, 'image/svg+xml')
        return self.send_error(404, not_found)

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path in ('/', '/index.html'):
            return self._send(_shell_page(WEB / 'shell' / 'classic' / 'mfd.html'), 'text/html; charset=utf-8')
        if path == '/f35':
            return self._send(_shell_page(WEB / 'shell' / 'f35' / 'f35.html'), 'text/html; charset=utf-8')
        if path == '/__reload-token':
            return self._send(str(_reload_token()).encode('utf-8'), 'text/plain; charset=utf-8')
        if path == '/__preview-push':
            return self._send(_preview_push(parsed.query), 'application/json; charset=utf-8')
        if path == '/thrl-demo':
            return self._file(REPO / 'tools' / 'thrl-demo.html', 'text/html; charset=utf-8')
        if path == '/config':
            return self._send(_config(self.server.server_address[1]), 'application/json; charset=utf-8')
        if path == '/hud-options':
            return self._send(_captured_or('hud-options', _hud_options), 'application/json; charset=utf-8')
        if path == '/wpt-options':
            return self._send(_captured_or('wpt-options', _wpt_options), 'application/json; charset=utf-8')
        if path == '/layout-options':
            return self._send(_captured_or('layout-options', _layout_options), 'application/json; charset=utf-8')
        if path == '/hud-presets':
            return self._send(_hud_presets_options(), 'application/json; charset=utf-8')
        if path == '/tgt-presets':
            return self._send(_tgt_presets_options(), 'application/json; charset=utf-8')
        if path == '/soi-excluded':
            cid = urllib.parse.parse_qs(parsed.query).get('cid', [''])[0]
            return self._send(_soi_excluded_json(cid), 'application/json; charset=utf-8')
        if path == '/keybinds-config':
            return self._send(_keybinds_config(), 'application/json; charset=utf-8')
        if path == '/keybinds-pressed':
            return self._send(json.dumps(KB_PRESSED).encode('utf-8'), 'application/json; charset=utf-8')
        if path == '/__pressed':   # ?on=p1:B4,p2:A3=0.42,key:G&deaf=1 — presses each once
            q = urllib.parse.parse_qs(parsed.query)
            KB_PRESSED.update(on={}, deaf="deaf" in q)
            KB_PRESSED.pop("ax", None)
            for s in filter(None, q.get("on", [""])[0].split(",")):
                s, _, value = s.partition("=")
                if value:
                    KB_PRESSED.setdefault("ax", {})[s] = float(value)
                KB_PRESSED["seq"] += 1
                KB_PRESSED["on"][s] = KB_PRESSED["seq"]
            return self._send(json.dumps(KB_PRESSED).encode('utf-8'), 'application/json; charset=utf-8')
        if path == '/keybinds-export':
            return self._send(_keybinds_export(parsed.query), 'application/json; charset=utf-8')
        if path == '/__devices':
            return self._send(_kb_devices(parsed.query), 'application/json; charset=utf-8')
        if path == '/__sysdmg':
            return self._send(_sysdmg(parsed.query), 'application/json; charset=utf-8')
        if path == '/rates-config':
            return self._send(_rates_config_merged(), 'application/json; charset=utf-8')
        if path == '/themes':
            return self._send(_themes_state(), 'application/json; charset=utf-8')
        if path == '/colors-override.css':
            active = _theme_active()
            css = _theme_css(active["colors"]) if active else ""
            return self._send(css.encode('utf-8'), 'text/css; charset=utf-8', {'Cache-Control': 'no-store'})
        if path == '/squad':
            return self._send(_squad_state(), 'application/json; charset=utf-8')
        if path == '/td-state':
            return self._send(_td_state(), 'application/json; charset=utf-8')
        if path == '/stat-state':
            return self._send(_stat_state(), 'application/json; charset=utf-8')
        if path == '/server-players':
            return self._send(_server_players(), 'application/json; charset=utf-8')
        if path == '/map-view':
            try:
                return self._send(_map_page('telemetry=1' in self.path), 'text/html; charset=utf-8')
            except OSError as e:
                return self.send_error(404, str(e))
        if path == '/tgt':
            return self._send(_tgt_page(), 'text/html; charset=utf-8')
        if path == '/wpt':
            try:
                return self._send(_wpt_page(), 'text/html; charset=utf-8')
            except OSError as e:
                return self.send_error(404, str(e))
        if path in ('/map', '/map.png', '/map.jpg'):
            return self._serve_captured('map', not_found='no captured map')
        if path == '/icon':
            typ = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('type', [''])[0]
            return self._serve_captured('icon:' + typ, mime='image/png', not_found='no captured icon')
        if path == '/weapon':
            name = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('name', [''])[0]
            return self._serve_captured('weapon:' + name, mime='image/png', fallback=WEAPON_SVG.encode('utf-8'))
        if path in ('/tgt-icon', '/building-icon'):
            # Real captured type sprite if a capture ran (manifest key 'tgt-icon:<t>' /
            # 'building-icon:<t>'); otherwise the generic placeholder, so both the vehicle and
            # building chips show *an* icon in the mock harness.
            typ = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('type', [''])[0]
            return self._serve_captured(path.lstrip('/') + ':' + typ, mime='image/png', fallback=TGT_ICON_SVG.encode('utf-8'))
        if path == '/hud-cat-icon':
            # Real captured category-row glyph if a capture ran (manifest key
            # 'hud-cat-icon:<CAT>'); otherwise the same generic placeholder as the vehicle/building
            # chips above, so the HUD page's category rows show *an* icon in the mock harness.
            cat = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('cat', [''])[0]
            return self._serve_captured('hud-cat-icon:' + cat, mime='image/png', fallback=TGT_ICON_SVG.encode('utf-8'))
        if path == '/bdf-icon':
            # Real captured ship-type icon or faction logo if a capture ran (manifest key
            # 'bdf-icon:<t>'); otherwise the generic diamond placeholder.
            typ = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('type', [''])[0]
            return self._serve_captured('bdf-icon:' + typ, mime='image/png', fallback=BDF_ICON_SVG.encode('utf-8'))
        if path == '/doc-list':
            return self._send(json.dumps(DOC_MOCK_FILES).encode('utf-8'), 'application/json; charset=utf-8')
        if path == '/doc-image':
            name = urllib.parse.parse_qs(parsed.query).get('name', [''])[0]
            if name not in DOC_MOCK_FILES:
                return self.send_error(404, 'no such doc image')
            safe = name.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
            svg = DOC_IMAGE_SVG_TEMPLATE.format(name=safe).encode('utf-8')
            return self._send(svg, 'image/svg+xml')
        if path == '/tgp.mjpg':
            # A captured still frame, served as a plain JPEG — an <img> tag can't tell the
            # difference from a live multipart stream, it just won't update. No capture yet:
            # the same placeholder shape as WEAPON_SVG/TGT_ICON_SVG.
            return self._serve_captured('tgp', mime='image/jpeg', fallback=TGP_SVG.encode('utf-8'))
        if path == '/airframe-layout':
            typ = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('type', [''])[0]
            layout = _asset_json('airframe-layout:' + typ)
            if layout:
                return self._send(json.dumps(layout).encode('utf-8'), 'application/json; charset=utf-8')
            return self.send_error(404, 'no captured airframe layout')
        if path == '/airframe':
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            typ = qs.get('type', [''])[0]
            part = qs.get('part', [''])[0]
            return self._serve_captured('airframe:' + typ + '|' + part, mime='image/png', not_found='no captured airframe part')
        if path.startswith('/assets/'):
            rel = posixpath.normpath(path[len('/assets/'):]).lstrip('/\\')
            web_fp = WEB.joinpath(*rel.split('/'))
            if web_fp.exists():
                return self._file(web_fp, _mime(rel), cache=True)
            return self._file(PREV.joinpath('assets', *rel.split('/')), _mime(rel))
        # Any page: /<name> -> src/web/pages/<name>/<name>.html (wpn, tgt, ...).
        name = path.lstrip('/')
        page = WEB / 'pages' / name / f'{name}.html'
        if name and '/' not in name and page.exists():
            return self._file(page, 'text/html; charset=utf-8', cache=True)
        rel = posixpath.normpath(path.lstrip('/')).lstrip('/\\')
        return self._file(PREV.joinpath(*rel.split('/')), _mime(rel))

    @staticmethod
    def _etag(fp):
        st = pathlib.Path(fp).stat()
        return '"%x-%x"' % (int(st.st_mtime), st.st_size)

    def _file(self, fp, mime, cache=False):
        fp = pathlib.Path(fp)
        # Mirror the mod's ServeAssetRel caching for the real src/web assets: ETag + revalidate each
        # load (Cache-Control: no-cache), returning a bodiless 304 when the client's validator still
        # matches. The harness validates per file (mtime+size) — handy while live-editing, so an
        # edited file busts on its own — where the mod uses one build MVID across all embedded
        # assets; the browser behaviour (200 then 304) is identical either way.
        if cache:
            try:
                etag = self._etag(fp)
            except OSError:
                return self.send_error(404, str(fp))
            if self.headers.get('If-None-Match') == etag:
                self.send_response(304)
                self.send_header('ETag', etag)
                self.send_header('Cache-Control', 'no-cache')
                self.end_headers()
                return
        try:
            body = fp.read_bytes()
        except OSError:
            return self.send_error(404, str(fp))
        self._send(body, mime, {'ETag': etag, 'Cache-Control': 'no-cache'} if cache else None)

    def _send(self, body, mime, extra=None):
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


# Threaded: the shell opens several connections at once (shell + map/page iframes + assets). A
# single-threaded server serialises them and stalls if any one handler blocks; ThreadingTCPServer
# keeps every reload responsive. daemon_threads so Ctrl+C (or a script that never calls shutdown())
# exits without waiting on open sockets. Module-level (not main()-local) so capture_screenshots.py
# can import this module and build its own instance without going through main()/argparse at all.
class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    # On Windows SO_REUSEADDR lets a SECOND instance bind the same port while the first is
    # alive — stale servers then keep answering with old code. Windows doesn't need the flag
    # to rebind after a normal exit, so only use it on POSIX (where it just skips TIME_WAIT).
    allow_reuse_address = os.name != "nt"

    def handle_error(self, request, client_address):
        # A real browser (capture_screenshots.py's Playwright driver, or just navigating away
        # mid-load) routinely aborts in-flight requests — a 404 probe it no longer needs, a
        # cancelled prefetch. That surfaces here as ConnectionAbortedError/ConnectionResetError on
        # whichever thread was mid-write; harmless, not a bug, but the default handler prints a
        # full traceback per occurrence and buries anything that's an actual problem. Only an
        # unexpected exception type still gets the traceback.
        exc = sys.exc_info()[1]
        if not isinstance(exc, (ConnectionAbortedError, ConnectionResetError, BrokenPipeError)):
            super().handle_error(request, client_address)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8782)),
                    help="port to bind (default $PORT or 8782)")
    ap.add_argument("--host", default="127.0.0.1",
                    help="address to bind (default 127.0.0.1; 0.0.0.0 to serve other LAN devices)")
    ap.add_argument("--open", action="store_true", help="open the shell in a browser on start")
    ap.add_argument("--capture", default=None,
                    help="serve this one preview/captures/<name>/ folder instead of following CURRENT")
    args = ap.parse_args()
    if not (WEB / "shell" / "classic" / "mfd.html").exists():
        raise SystemExit("ERROR: src/web/shell/classic/mfd.html missing.")
    global CAPTURE_OVERRIDE
    CAPTURE_OVERRIDE = args.capture
    with Server((args.host, args.port), H) as s:
        url = f"http://127.0.0.1:{args.port}/"
        print(f"serving on {url}")
        lan_ip = _detect_lan_ip() if args.host != "127.0.0.1" else ""
        if lan_ip:
            print(f"LAN: http://{lan_ip}:{args.port}/")
        if args.open:
            webbrowser.open(url)
        try:
            s.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")


if __name__ == "__main__":
    main()
