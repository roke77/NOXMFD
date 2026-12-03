// MAP page — the VIEW half: canvas rendering, the HUD readout, and pan/zoom/follow/select
// interactions. The telemetry transport + the derive-and-broadcast "provider" role live in
// TelemetrySource (telemetry-source.js); this file instantiates it and renders the frames it
// hands back. See src/web/README.md for why MAP is the telemetry tap.
import { TelemetrySource, gridLabel, gridToWorld, gridEntryRange } from '/assets/services/telemetry-source.js';
import { createPadCursor } from '/assets/services/pad-cursor.js';

let viewActive = true;
let disposed = false;
let resizeObserver = null;
const animationFrames = new Set();
function scheduleFrame(callback) {
  if (!viewActive || disposed) return;
  const id = requestAnimationFrame(() => {
    animationFrames.delete(id);
    if (viewActive && !disposed) callback();
  });
  animationFrames.add(id);
}

// ── State (declared first so callbacks never hit a temporal dead zone) ──────────
let   lastData  = null;        // last rendered frame (the source hands it to renderFrame)
let   mapMeta   = null;        // { w, h, ox, oy, rw, rh } — the view's copy, for worldToBase /
                                // gridLabel; rw/rh (issue #65) is the mission's real reachable
                                // extent, w/h the smaller square the minimap image itself covers

// Map-icon sizes switch with zoom: larger when zoomed in, smaller when zoomed out — so icons
// stay legible up close without cluttering the full-extent view. Picked by iconBase() /
// fallbackSize() against the zoom threshold defined below.
const ICON_BASE_IN  = 20, ICON_BASE_OUT  = 15;   // player + unit base size (px), scaled by iconScale
const FALLBACK_IN   = 10, FALLBACK_OUT   = 7;    // icon-less square size (px)
const HIT_PAD = 4;             // extra px around an icon that still counts as a hover hit
let   hitTargets = [];         // [{cx, cy, r, label, detail}] rebuilt every drawOverlay() for hover
// Placed waypoints/steer points a long-press can land on to delete instead of add (issue #38's
// "press-and-hold again to remove" extension) — separate from hitTargets above since nav points
// aren't hover-labeled or tap-selected, only long-press-hit. Rebuilt every drawOverlay() alongside
// hitTargets, by drawWaypoints()/drawSteerPoints().
let   navHitTargets = [];       // [{cx, cy, r, kind: 'waypoint'|'steerpoint', index|id}]
let   view = { zoom: 1, panX: 0, panY: 0 };   // map view: pan in screen px, zoom about canvas centre
const MIN_ZOOM = 1;
// The ceiling matches the in-game map's closest zoom for the loaded map (MapTransform.maxZoom).
function clampZoom(z) { return Math.max(MIN_ZOOM, Math.min(MapTransform.maxZoom(mapMeta), z)); }
// How far past the map image's own edge pan/cursor may reach, as a fraction of the image's dw/dh
// (see MapTransform.clampPan) — issue #65: a mission's real reachable extent (mapMeta.rw/rh, the
// server's MapReachW/H) can run past the square the minimap IMAGE covers (mapMeta.w/h), so a zero
// margin clamps the camera/cursor short of real content. Derived per mission, not a flat guess:
// zero whenever the server has no reach data beyond the image (rw/rh missing or no bigger than
// w/h), so a mission without it keeps the old exact-image clamp.
function edgeMarginFrac(w, reach) {
  return (reach && w > 0 && reach > w) ? (reach - w) / (2 * w) : 0;
}
// Icons grow once the map is zoomed in to 4x or more: below 4 uses the small OUT sizes, 4 and up
// the larger IN sizes.
const ICON_ZOOM_THRESHOLD = 4;
function zoomedIn()     { return view.zoom >= ICON_ZOOM_THRESHOLD; }
function iconBase()     { return zoomedIn() ? ICON_BASE_IN : ICON_BASE_OUT; }
function fallbackSize() { return zoomedIn() ? FALLBACK_IN  : FALLBACK_OUT; }
let   followPlayer = false;    // when on (and zoomed in), keep the player icon centred
// When on (and zoomed in), keep SharedSelection's unit centred instead of the player — an
// extension's TRACK ON MAP toggle (docs/atc-extension-support.md item 3 follow-on), driven by
// d.selectedUnitTrack each frame, never persisted (renderFrame below resets it on disconnect the
// same way followPlayer resets on a mission end).
let   trackingSelectedUnit = false;
// LOCATE ON MAP's one-shot center (Api.LocateOnMap): d.selectedUnitCenter counts the requests, and
// each change centers once on the next draw. null until the first frame, which only records the
// count, so opening MAP later never jumps to an old request.
let   centerSeq = null;
let   centerPending = false;
let   gridOn      = false;    // coordinate grid overlay (issue #41), default off

// ── Waypoints/routes (issue #38) ──────────────────────────────────────────────────
let   waypointRoute = null;    // WaypointsStore's active route, cached for drawWaypoints()
let   steerPoints = [];
let   activeSteerPointId = null;
// Route colours: --no-route-cyan for the line and markers ahead, --no-amber for the waypoint the
// WPT readout tracks (WPT's compass needle and the in-game HUD cue use the same amber),
// --no-reached-gray behind. A steer point is --no-green, not route cyan, since it isn't a route.
function refreshWaypointRoute() {
  if (disposed) return;
  const data = WaypointsStore.load();
  waypointRoute = WaypointsStore.getActiveRoute();
  steerPoints = data.steerPoints || [];
  activeSteerPointId = data.activeSteerPointId || null;
  updateRouteChip();
}
// ROUTE chip (bottom-right status row) — the active route's name, same show/hide-when-empty
// pattern as CURSOR (updateCursorChip). No active route: hidden, same as CURSOR with nothing hovered.
function updateRouteChip() {
  if (waypointRoute) { routeBar.textContent = 'ROUTE: ' + waypointRoute.name; routeBar.className = 'mfd-chip'; }
  else { routeBar.className = 'mfd-chip empty'; }
}
// The plugin is the single source of truth for routes (docs/hud-waypoint-indicator.md) — the
// WPT page (a separate iframe), another device's browser, or this map's own edits all converge
// through WaypointsStore's poll of /wpt-options, which fires this event on any real change.
window.addEventListener('wptroutes:changed', function() { refreshWaypointRoute(); drawOverlay(); });

// ── PAD cursor (docs/page-cursor.md, docs/map-cursor.md) ──────────────────────────
// A crosshair standing in for the mouse/touch while this MAP is the HOTAS-driven SOI focus. The
// shell alone decides whether that's true — cursor/cursor-select/cursor-focus messages only ever
// arrive here while this surface is the SOI's focused MAP — so this file just answers "where is the
// cursor, and what's under it," the same way it already does for a mouse click. The crosshair
// element/position/integrator live in the shared pad-cursor.js module (also used by TGT/HUD);
// this page only supplies the clamp rect and the select callback.
const CURSOR_HIT_PAD = 16;   // extra reach around an icon — coarser than a mouse, finer than a fat touch tap

// ── Persisted view (FLW + ZOOM) ───────────────────────────────────────────────────
// FLW and ZOOM persist across navigation in sessionStorage, shared same-origin by the shell
// and every map iframe (full view, both split panes). In full view the map iframe stays alive
// behind the page frame, so its state already survives a page switch; this also covers the
// cases where the iframe DOES reload (a split pane, a shell reload) and the mission-exit reset —
// so coming back to MAP always restores the last FLW + ZOOM. First run (no stored value) seeds
// the defaults: follow ON and a medium zoom, so MAP opens centred on the player and zoomed in
// enough for follow to bite (it only re-centres while view.zoom > MIN_ZOOM).
const VIEW_STORE_KEY = 'noxmfd.map.view';
const DEFAULT_FOLLOW = true;
const DEFAULT_ZOOM   = 4;     // close enough for follow to bite, still wide enough to see the area — tune here
const DEFAULT_GRID   = false; // coordinate grid overlay (issue #41) — off by default, toggleable
function loadPersistedView() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(VIEW_STORE_KEY) || 'null'); } catch (_) {}
  const z = saved && typeof saved.zoom === 'number' ? saved.zoom : DEFAULT_ZOOM;
  view.zoom = clampZoom(z);
  followPlayer = saved && typeof saved.follow === 'boolean' ? saved.follow : DEFAULT_FOLLOW;
  gridOn = saved && typeof saved.grid === 'boolean' ? saved.grid : DEFAULT_GRID;
}
function savePersistedView() {
  try { sessionStorage.setItem(VIEW_STORE_KEY, JSON.stringify({ zoom: view.zoom, follow: followPlayer, grid: gridOn })); } catch (_) {}
}
// Unit icons are drawn at ICON_ALPHA through `screen` compositing: on the dark map, screen adds
// light instead of covering what is under it, so two icons that overlap stay individually readable
// (the top one lightens the one below instead of painting over it). The glow baked into each icon
// sprite already relies on that property.
const ICON_ALPHA   = 0.8;
const STALE_ALPHA  = 0.5;   // a stale contact fades to half of that (F2)
// A unit the TGT filters exclude (u.ex, TargetListSelector.CheckExclusions). The game's own map
// multiplies the icon's whole RGBA by 0.67 (UnitMapIcon_UpdateColor) — darker AND more transparent.
// MAP dims the colour only, and deeper than that: an excluded icon keeps ICON_ALPHA so it never
// fades into the map, while a colour cut to 0.4 reads clearly as "filtered out" next to a live icon.
const EXCLUDED_DIM = 0.4;
// Memoized: it runs per excluded contact per redraw, over a handful of distinct colours.
const dimCache = Object.create(null);
function dimHex(hex, k) {
  const key = hex + '/' + k;
  if (dimCache[key]) return dimCache[key];
  const m = /^#([0-9a-f]{6})/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const c = s => Math.round(((n >> s) & 255) * k).toString(16).padStart(2, '0');
  return (dimCache[key] = '#' + c(16) + c(8) + c(0));
}
// Canvas can't resolve var(), so theme colours (shared/colors.css) are read from the computed style
// and cached. Only called while drawing, by which point the stylesheet has loaded; an empty read is
// not cached.
const themeCache = Object.create(null);
function theme(name) {
  if (themeCache[name]) return themeCache[name];
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (v) themeCache[name] = v;
  return v;
}
// theme-live.js fires 'no-theme' after the shell applies a changed CFG > UI theme.
window.addEventListener('no-theme', () => {
  for (const k in themeCache) delete themeCache[k];
  themeFactions = null;
});
// A theme RGB triple as #rrggbb, for colours that go through dimHex.
// Cached beside theme()'s own entries (key '#' + name), so a theme change clears both.
function themeHex(rgbName) {
  const key = '#' + rgbName;
  if (themeCache[key]) return themeCache[key];
  const rgb = theme(rgbName);
  const hex = '#' + rgb.split(',').map(v => (+v).toString(16).padStart(2, '0')).join('');
  if (rgb) themeCache[key] = hex;
  return hex;
}
// A squadmate's aircraft (issue #48, docs/squadron-transport.md) is --no-squad. It takes priority
// over the plain faction color, but never applies to the viewer's own plane — that's a separate
// draw call below that never reads factionColors at all, so there's nothing here for it to override.
// factionColors comes from the game's HUD colors; until then, the theme's (themeFactionColors).
let   factionColors = null;
let   themeFactions = null;
function themeFactionColors() {
  return themeFactions || (themeFactions =
    { 0: theme('--no-neutral-gray'), 1: themeHex('--no-green-rgb'), 2: themeHex('--no-red-rgb') });
}
// Per-unit-type overrides from a registered extension (docs/vanilla-icons-plus-extension.md),
// keyed by the same type name contacts carry as "t". { hex, f? } — f, when present, restricts the
// override to that one faction (0 neutral/1 friendly/2 enemy), matching factionColors' own keys.
let   typeColors = {};
// Per-unit-INSTANCE overrides (docs/atc-extension-support.md item 2), keyed by a contact's "id".
// Additive, not a recolor: drawn as a ring around the icon (drawStatusRing below) rather than fed
// into `hex` the way typeColors is — the ticket this exists for (ATC's status-on-MAP requirement)
// wants the unit's normal faction/type identification to stay visible underneath.
let   idColors = {};
const iconImages = {};         // unitName -> { img, ready }   (raw sprite, fetched once)
// "unitName|#hex" -> { cv, iw, ih }  (pre-tinted + pre-glowed). The hex is part of the key, so a
// color change (a live faction/type override) already misses the cache and re-bakes on its own —
// no separate invalidation needed; a stale-colored entry can never be returned.
const iconTints  = {};

// Map threat overlay — replicates the game's DynamicMap radar pings (DynamicMap.ShowRadarPing):
// a spoke from each emitter toward the player, tier-coloured (white search / yellow track /
// red lock) with alpha fading as the ping ages (fr). And the incoming-missile cue
// (UnitMapIcon.SetMissileWarning): a triangle flashing red<->yellow that points at the player.
const RWR_LINE_RGB   = ['220,220,220', '255,210,30', '255,59,48'];  // search / track / lock
const RWR_LINE_ALPHA = [0.5, 0.7, 0.95];                            // base alpha per tier, scaled by fr

// ── DOM refs ────────────────────────────────────────────────────────────────────
const mapImg   = document.getElementById('map-img');
const overlay  = document.getElementById('overlay');
const oc       = overlay.getContext('2d');
const gridBar   = document.getElementById('grid-bar');
const cursorBar = document.getElementById('cursor-bar');
const routeBar  = document.getElementById('route-bar');
const slewPad   = document.getElementById('slew-pad');
const slewDisp  = document.getElementById('slew-disp');
const slewErr   = document.getElementById('slew-err');
const slewKeys  = document.getElementById('slew-keys');
const jamBar    = document.getElementById('jam-bar');
const unitLabel = document.getElementById('unit-label');
const cursorEl  = document.getElementById('soi-cursor');   // SOI crosshair — see pad-cursor.js

// The overlay is rasterised at device resolution: its backing store (overlay.width/height) is the
// panel's CSS size × devicePixelRatio, so a HiDPI display — a tablet/phone, a scaled desktop, a
// zoomed browser — gets its own pixels instead of an upscaled 1× bitmap. Everything else in this
// file stays in CSS px: drawing, hit-testing and the world⇄pixel maths all use viewSize. Nothing
// else may read overlay.width/height as a size — those are device px, and disposeMap is the only
// other place that writes them.
const viewSize = { w: 0, h: 0 };
// The ratio the backing store is currently sized for. drawOverlay re-checks it every draw because a
// DPR change need not fire a resize this page can see (a window moved between differently scaled
// displays can keep its CSS size, and the panel observer only watches the panel): without the
// re-check the canvas would keep the old density and stay soft.
let appliedDpr = 0;
function currentDpr() { return window.devicePixelRatio || 1; }

// The PAD cursor instance: clamps to the map image's rect (same footprint pan is clamped to, so it
// can't wander into the letterboxed margin), and Select picks the nearest unselected contact
// within CURSOR_HIT_PAD, same body as a mouse click / touch tap (selectAt, defined below).
const cursor = createPadCursor({
  el: cursorEl,
  clampRect: imgRect,
  // Every keybind action goes through activePos(), so it lands under whichever pointer is in use.
  onSelect: () => {
    const p = activePos();
    if (p && !padPress(p.x, p.y) && !slewAt(p.x, p.y)) selectAt(p.x, p.y, CURSOR_HIT_PAD);
  },
  // Cursor Select held past holdMs = waypoint placement, or removal if held over an existing one
  // (issue #38).
  onHold: () => { const p = activePos(); if (p) placeNavigationPointAt(p.x, p.y, CURSOR_HIT_PAD); },
  onEdge: onCursorEdge,
  onMove: function(x, y) {
    updateCursorChip(x, y);   // CURSOR chip tracks the PAD cursor too, not just the mouse
    document.getElementById('map-panel').classList.toggle('pad-mode', x != null);   // one pointer on screen
  },
});

// One pointer at a time: the mouse or the keybind-driven PAD cursor, whichever was used last. The
// other is hidden and ignored, so a keyboard-and-mouse player never sees two crosshairs and the
// slew keybind lands where the visible one is. The PAD cursor is the default until the mouse moves.
let padMode = true;
let mousePos = null;   // the mouse in overlay px while it is over the map, else null
function setPadMode(on) {
  if (on === padMode) return;
  padMode = on;
  cursor.setHidden(!on);
}
function activePos() { return padMode ? cursor.getPos() : mousePos; }

// Edge-panning (docs/page-cursor.md #3): the cursor lives in screen space and never leaves
// imgRect(), so pushing it against a border while more map exists past it (zoomed in) instead
// shifts the map that way, revealing what's past the edge — a 4-axis scroll, like an RTS map at
// the screen's border. Only while NOT following: under FLW the view is already re-centring on the
// player every frame (drawOverlay), and panning here would just fight that. ex/ey are how far past
// the rect (in screen px) the cursor's raw position landed this tick; clampPan already keeps the
// pan within the zoomed footprint, so this is a no-op at zoom=1 (nothing to reveal) with no extra
// gating needed.
const EDGE_PAN_SPEED = 700;   // screen px/second at full push, matching pad-cursor.js's own SPEED
function onCursorEdge(ex, ey, dt) {
  if (!mapMeta || followPlayer) return;
  if (ex) view.panX -= Math.sign(ex) * EDGE_PAN_SPEED * dt;
  if (ey) view.panY -= Math.sign(ey) * EDGE_PAN_SPEED * dt;
  clampPan();
  drawOverlay();
}

// ── Canvas geometry ──────────────────────────────────────────────────────────────
// Sizes the backing store to the panel at device resolution and sets the DPR transform every draw
// goes through. The canvas attributes are only rewritten when the pixel count actually changes:
// assigning them clears the canvas and resets its 2D state, so a same-size resize costs nothing.
function resizeOverlay() {
  if (!viewActive || disposed) return;
  const panel = document.getElementById('map-panel');
  const dpr = currentDpr();
  viewSize.w = panel.clientWidth;
  viewSize.h = panel.clientHeight;
  const bw = Math.round(viewSize.w * dpr);
  const bh = Math.round(viewSize.h * dpr);
  if (overlay.width !== bw) overlay.width = bw;
  if (overlay.height !== bh) overlay.height = bh;
  oc.setTransform(dpr, 0, 0, dpr, 0, 0);   // CSS px in, device px out — for every draw below
  appliedDpr = dpr;
  clampPan();       // pan limits depend on the viewport size; keep the view valid after a resize
  cursor.resize();  // same — the cursor's clamp rect shrank/grew too
  drawOverlay();
}

// Where the contain-fitted map image actually renders inside the overlay (letterbox-aware).
// The coordinate maths itself lives in map-transform.js, pure and unit-checked (its round trip is
// what the CURSOR chip's grid label rides on). This binds it to the live canvas/image/view/meta —
// the geometry the page owns and the module deliberately doesn't.
function geom() {
  return {
    canvas: { w: viewSize.w, h: viewSize.h },
    img: { w: mapImg.naturalWidth || viewSize.w, h: mapImg.naturalHeight || viewSize.h },
    view: view,
    meta: mapMeta,
  };
}

function imgRect() { return MapTransform.imgRect(geom()); }
function viewTransform(px, py) { return MapTransform.viewTransform(geom(), px, py); }
function worldToBase(wx, wz) { return MapTransform.worldToBase(geom(), wx, wz); }
function worldToOverlay(wx, wz) { return MapTransform.worldToOverlay(geom(), wx, wz); }
function overlayToWorld(sx, sy) { return MapTransform.overlayToWorld(geom(), sx, sy); }

function onScreen(p, pad) {
  return p && p.cx != null && p.cy != null &&
         p.cx >= -pad && p.cx <= viewSize.w + pad &&
         p.cy >= -pad && p.cy <= viewSize.h + pad;
}

// The module returns the clamped pair rather than mutating; the live view state stays owned here.
function clampPan() {
  const fx = mapMeta ? edgeMarginFrac(mapMeta.w, mapMeta.rw) : 0;
  const fy = mapMeta ? edgeMarginFrac(mapMeta.h, mapMeta.rh) : 0;
  const c = MapTransform.clampPan(geom(), view.panX, view.panY, fx, fy);
  view.panX = c.panX;
  view.panY = c.panY;
}

// gridLabel(wx, wz, meta) is imported from telemetry-source.js (shared with the target derive).

// Fetches a unit type's map icon. The mod extracts icons gradually, so a type's icon may
// 404 the first time we ask — retry with backoff until it's ready (or give up after a while
// for types that genuinely have no icon, leaving the square fallback).
function ensureIconImage(type) {
  if (!viewActive || disposed) return;
  if (!type) return;
  let e = iconImages[type];
  if (!e) e = iconImages[type] = { img: null, ready: false, pending: false, none: false, tries: 0, lastTry: 0 };
  if (e.ready || e.pending || e.none || e.tries >= 8) return;
  const now = performance.now();
  if (e.tries > 0 && now - e.lastTry < 1500) return;   // back off between retries

  e.pending = true; e.tries++; e.lastTry = now;
  const img = new Image();
  e.img = img;
  img.onload  = function() {
    if (disposed) return;
    // 1×1 = the server's "no icon" sentinel (buildings etc.): stop asking, keep the square fallback.
    if (img.naturalWidth <= 1 && img.naturalHeight <= 1) { e.none = true; e.pending = false; return; }
    e.img = img; e.ready = true; e.pending = false; drawOverlay();
  };
  img.onerror = function() { e.pending = false; };      // not captured yet — retry on a later frame
  img.src = '/icon?type=' + encodeURIComponent(type) + '&v=' + e.tries;
}

// Pre-tinted + pre-glowed icon for a (type,color), cached. We bake the faction-colour glow
// into the canvas ONCE here instead of setting canvas shadowBlur on every draw — per-draw
// shadowBlur is the single most expensive 2D op, and with dozens of contacts redrawn at 10 Hz
// it would dominate MAP/RWR redraw cost. Returns { cv, iw, ih } or null if not loaded;
// cv is padded by GLOW_PAD on every side so the baked glow has room to bleed.
const GLOW_BLUR = 8;    // blur radius baked into the icon glow
const GLOW_PAD  = 12;   // canvas padding (source px) to contain the blur spread
function tintedIcon(type, hex) {
  const base = iconImages[type];
  if (!base || !base.ready) return null;
  const key = type + '|' + hex;
  let e = iconTints[key];
  if (!e) {
    const iw = base.img.naturalWidth, ih = base.img.naturalHeight;
    // Tint first (source-in recolours opaque pixels, keeps the icon's alpha).
    const tint = document.createElement('canvas');
    tint.width = iw; tint.height = ih;
    const tcx = tint.getContext('2d');
    tcx.drawImage(base.img, 0, 0);
    tcx.globalCompositeOperation = 'source-in';
    tcx.fillStyle = hex;
    tcx.fillRect(0, 0, iw, ih);
    // Bake the glow: one shadowed draw paints both the sharp icon and its blurred halo.
    const cv = document.createElement('canvas');
    cv.width = iw + GLOW_PAD * 2; cv.height = ih + GLOW_PAD * 2;
    const cx = cv.getContext('2d');
    cx.shadowColor = hex;
    cx.shadowBlur  = GLOW_BLUR;
    cx.drawImage(tint, GLOW_PAD, GLOW_PAD);
    e = iconTints[key] = { cv: cv, iw: iw, ih: ih };
  }
  return e;
}

// Draws one icon at a screen position. When no game icon is available, falls back to a
// square symbol — the same generic marker the game uses for units without a specific icon.
// Returns the icon's on-screen half-extent (in px) so callers can record a hover hotspot.
function drawIcon(type, hex, cx, cy, hdg, orient, basePx, scale) {
  const t = tintedIcon(type, hex);
  oc.save();
  oc.translate(cx, cy);
  let r;
  if (t) {
    if (orient) oc.rotate(hdg * Math.PI / 180);
    // Size the ICON to h (its on-screen size is unchanged); the padded glow canvas is drawn
    // larger by the pad ratio so the baked glow bleeds symmetrically around the icon.
    const h  = basePx * (scale || 1);
    const w  = h * (t.iw / t.ih);
    const pw = w * (t.cv.width  / t.iw);
    const ph = h * (t.cv.height / t.ih);
    oc.drawImage(t.cv, -pw / 2, -ph / 2, pw, ph);
    r = Math.max(w, h) / 2;
  } else {
    const s = fallbackSize();
    oc.fillStyle = hex;
    oc.fillRect(-s / 2, -s / 2, s, s);
    r = s / 2;
  }
  oc.restore();
  return r;
}

// Per-unit-instance color ring (docs/atc-extension-support.md item 2) — a plain outline around the
// icon, not a recolor, so whatever drew it (an ATC status, say) never hides the unit's own
// faction/type identification underneath. Distinct look from drawTargetBox's corner brackets
// (that's a lock indicator, this is a generic third-party marker) so the two never read as the
// same kind of thing on a contact that happens to carry both.
function drawStatusRing(cx, cy, r, hex) {
  oc.save();
  oc.beginPath();
  oc.arc(cx, cy, r + 5, 0, Math.PI * 2);
  oc.strokeStyle = hex;
  oc.lineWidth = 2.5;
  oc.globalAlpha = 0.9;
  oc.stroke();
  oc.restore();
}

// Draws a square target box (corner brackets) around an icon to mark one of the player's
// locked targets. Faction colour stays on the icon underneath; the box conveys "targeted".
function drawTargetBox(cx, cy, half) {
  oc.save();
  oc.translate(cx, cy);
  oc.lineCap     = 'round';
  const s = half;
  const k = Math.max(3, s * 0.5);   // corner arm length
  oc.beginPath();
  oc.moveTo(-s, -s + k); oc.lineTo(-s, -s); oc.lineTo(-s + k, -s);   // top-left
  oc.moveTo( s - k, -s); oc.lineTo( s, -s); oc.lineTo( s, -s + k);   // top-right
  oc.moveTo( s,  s - k); oc.lineTo( s,  s); oc.lineTo( s - k,  s);   // bottom-right
  oc.moveTo(-s + k,  s); oc.lineTo(-s,  s); oc.lineTo(-s,  s - k);   // bottom-left
  // Cheap glow: a wide translucent underlay plus the bright core. This keeps the lock brackets
  // legible without paying canvas' live shadowBlur cost on every target redraw.
  oc.strokeStyle = theme('--no-target-orange');
  oc.globalAlpha = 0.35;
  oc.lineWidth   = 5;
  oc.stroke();
  oc.globalAlpha = 1;
  oc.lineWidth   = 1.5;
  oc.stroke();
  oc.restore();
}

// Radar-warning spokes: a line from each emitter toward the player, coloured by tier and
// fading with ping freshness — the same grey/yellow/red lines the game draws on its map.
// Drawn under the unit icons so the icons stay readable on top.
function drawRwrLines() {
  if (!lastData || !Array.isArray(lastData.rwr) || !lastData.world) return;
  const pp = worldToOverlay(lastData.world.x, lastData.world.z);
  if (!pp) return;
  oc.save();
  oc.lineCap = 'round';
  for (const c of lastData.rwr) {
    const ep = worldToOverlay(c.x, c.z);
    if (!ep) continue;
    const tr  = c.tr || 0;
    const fr  = (typeof c.fr === 'number') ? Math.max(0, Math.min(1, c.fr)) : 1;
    const rgb = RWR_LINE_RGB[tr]   || RWR_LINE_RGB[0];
    const a   = (RWR_LINE_ALPHA[tr] || RWR_LINE_ALPHA[0]) * Math.max(0.15, fr);
    const core = (tr === 2) ? 2.4 : 1.8;   // lock a touch bolder
    // Cheap glow: a wider, fainter underlay then the bright core — replaces a per-line
    // shadowBlur pass (two thin strokes are far cheaper than a blur).
    oc.beginPath(); oc.moveTo(ep.cx, ep.cy); oc.lineTo(pp.cx, pp.cy);
    oc.strokeStyle = 'rgba(' + rgb + ',' + (a * 0.35).toFixed(3) + ')';
    oc.lineWidth   = core + 3;
    oc.stroke();
    oc.beginPath(); oc.moveTo(ep.cx, ep.cy); oc.lineTo(pp.cx, pp.cy);
    oc.strokeStyle = 'rgba(' + rgb + ',' + a.toFixed(3) + ')';
    oc.lineWidth   = core;
    oc.stroke();
  }
  oc.restore();
}

// Incoming missiles: the game's actual missile-warning sprite (served at /icon?type=__missilewarn)
// at each missile's map position, oriented to its travel heading and flashing red<->yellow
// (color = (1, sin(t·20)·0.5+0.5, 0), matching UnitMapIcon.SetMissileWarning). Drawn last (on
// top) since it's the most urgent cue; self-animated via the threat timer.
const MISSILE_ICON = '__missilewarn';
const MISSILE_BASE_IN = 15, MISSILE_BASE_OUT = 11;   // full icon height (px) by zoom level
function drawMissiles() {
  if (!lastData || !Array.isArray(lastData.mw) || !lastData.world) return;
  const t = performance.now() / 1000;
  let g = Math.round((Math.sin(t * 20) * 0.5 + 0.5) * 255);   // game flash: red (0) <-> yellow (255)
  g = Math.min(255, Math.round(g / 32) * 32);                 // quantise so tintedIcon's cache stays small
  const hex = '#ff' + ('0' + g.toString(16)).slice(-2) + '00';
  const base = zoomedIn() ? MISSILE_BASE_IN : MISSILE_BASE_OUT;
  for (const m of lastData.mw) {
    const mp = worldToOverlay(m.x, m.z);
    if (!onScreen(mp, 48)) continue;
    ensureIconImage(MISSILE_ICON);
    // Orient to the missile's travel heading (like the game's map icon); 1.2× flash boost.
    const r = drawIcon(MISSILE_ICON, hex, mp.cx, mp.cy, m.h || 0, typeof m.h === 'number', base, 1.2);
    hitTargets.push({ cx: mp.cx, cy: mp.cy, r: r + HIT_PAD,
                      label: (m.st ? m.st + ' MISSILE' : 'MISSILE'), color: theme('--no-threat-red') });
  }
}

// Radar jamming (replicates the game's MAP JammedMarker): a yellow line from a jammed unit's
// icon to whoever is jamming it, plus a small lightning glyph on the jammed icon itself. The
// glyph always shows once jm is true (matching the game keeping its jammedImage on regardless
// of the line); the line only draws when the jammer's own position can be resolved — either
// another tracked contact (jb matched by id) or the player (jb === playerId).
function jamTargetPos(id) {
  if (!lastData) return null;
  if (lastData.playerId && id === lastData.playerId) return worldToOverlay(lastData.world.x, lastData.world.z);
  if (Array.isArray(lastData.contacts)) {
    for (const c of lastData.contacts) if (c.id === id) return worldToOverlay(c.x, c.z);
  }
  return null;
}
function drawJamLines() {
  if (!lastData) return;
  oc.save();
  oc.strokeStyle = 'rgba(' + theme('--no-jam-yellow-rgb') + ', 0.85)';
  oc.lineWidth = 1.5;
  oc.lineCap = 'round';
  if (Array.isArray(lastData.contacts)) {
    for (const c of lastData.contacts) {
      if (!c.jm || !c.jb) continue;
      const from = worldToOverlay(c.x, c.z), to = jamTargetPos(c.jb);
      if (!from || !to) continue;
      oc.beginPath(); oc.moveTo(from.cx, from.cy); oc.lineTo(to.cx, to.cy); oc.stroke();
    }
  }
  if (lastData.pjm && lastData.pjb && lastData.world) {
    const from = worldToOverlay(lastData.world.x, lastData.world.z), to = jamTargetPos(lastData.pjb);
    if (from && to) { oc.beginPath(); oc.moveTo(from.cx, from.cy); oc.lineTo(to.cx, to.cy); oc.stroke(); }
  }
  oc.restore();
}
// A hand-drawn bolt, not the '⚡' glyph: that emoji is a multi-color font glyph (its own baked-in
// yellow-to-black shading), so fillStyle never actually touches its fill — only the shadow halo
// took our color, which is why it read as a gradient instead of solid orange.
// Centered directly on the jammed icon (same footprint, r matching drawIcon's own half-extent),
// fully opaque, ringed by a dotted circle so the marker reads as "this unit" even overlapping
// the icon underneath.
function drawJamGlyph(cx, cy, r) {
  const s = r * 2.4;
  oc.save();
  oc.strokeStyle = theme('--no-target-orange');
  oc.lineWidth = 1.5;
  oc.setLineDash([3, 3]);
  oc.beginPath();
  oc.arc(cx, cy, r + 5, 0, Math.PI * 2);
  oc.stroke();
  oc.setLineDash([]);
  oc.translate(cx, cy);
  oc.fillStyle = theme('--no-target-orange');
  oc.beginPath();
  oc.moveTo(s * 0.15, -s * 0.5);
  oc.lineTo(-s * 0.15, s * 0.05);
  oc.lineTo(s * 0.05, s * 0.05);
  oc.lineTo(-s * 0.1, s * 0.5);
  oc.lineTo(s * 0.25, -s * 0.02);
  oc.lineTo(s * 0.05, -s * 0.02);
  oc.closePath();
  oc.fill();
  oc.restore();
}

// ── Coordinate grid overlay (issue #41) ─────────────────────────────────────────────
// Redraws the game's own major/minor grid-square scheme — the same math gridLabel() uses to name
// a point (e.g. "Li36"), run in reverse to find which lines cross the map: minor lines every 1 km,
// bolder major lines + edge labels (numbers along the top, letters down the left, matching the
// native in-game map's placement) every 10 km. Toggleable via the GRID key, off by default.
// Iterated by integer grid-line index rather than accumulating world-unit floats, so "is this a
// major line" (index % 10 === 0) never drifts off after many additions.
// Zoomed in far enough for a 1 km square to hold its name, a second, smaller row of edge labels
// names each square (40..49 along the top, Ja..Jj down the left), as the native map does.
const GRID_MINOR_UNIT  = 1000;   // world units per minor line (1 km)
const GRID_LINES_PER_MAJOR = 10; // minor lines between major lines (10 km majors)
const GRID_MINOR_LABEL_PX = 36;  // on-screen width of a 1 km square before its labels show
function drawGrid() {
  if (!gridOn || !mapMeta || mapMeta.w <= 0 || mapMeta.h <= 0) return;
  // Drawn out to the mission's real reachable extent (rw/rh, issue #65), not just the smaller w/h
  // square the minimap image covers — worldToOverlay projects correctly past the image either way.
  const rw = mapMeta.rw || mapMeta.w, rh = mapMeta.rh || mapMeta.h;
  const wMinX = -rw / 2, wMaxX = rw / 2;
  const wMinZ = -rh / 2, wMaxZ = rh / 2;
  // Grid-space (vx,vz) bounds the map spans — gridLabel's vx = ox+wx, vz = oy-wz — clamped to 0
  // since gridLabel itself treats negative grid-space as "off the labelled grid".
  const vMinX = Math.max(0, mapMeta.ox + wMinX), vMaxX = mapMeta.ox + wMaxX;
  const vMinZ = Math.max(0, mapMeta.oy - wMaxZ), vMaxZ = mapMeta.oy - wMinZ;
  let iMinX = Math.ceil(vMinX / GRID_MINOR_UNIT), iMaxX = Math.floor(vMaxX / GRID_MINOR_UNIT);
  let iMinZ = Math.ceil(vMinZ / GRID_MINOR_UNIT), iMaxZ = Math.floor(vMaxZ / GRID_MINOR_UNIT);
  // Only the lines the canvas shows, plus one beyond each edge so a square cut by the edge still
  // has both its lines and its label. Zoomed in, the full extent is mostly off-canvas.
  const tl = overlayToWorld(0, 0), br = overlayToWorld(viewSize.w, viewSize.h);
  if (tl && br) {
    iMinX = Math.max(iMinX, Math.floor((mapMeta.ox + tl.x) / GRID_MINOR_UNIT));
    iMaxX = Math.min(iMaxX, Math.ceil((mapMeta.ox + br.x) / GRID_MINOR_UNIT));
    iMinZ = Math.max(iMinZ, Math.floor((mapMeta.oy - tl.z) / GRID_MINOR_UNIT));
    iMaxZ = Math.min(iMaxZ, Math.ceil((mapMeta.oy - br.z) / GRID_MINOR_UNIT));
  }

  oc.save();
  oc.lineWidth = 1;
  // Vertical lines (constant world X).
  for (let i = iMinX; i <= iMaxX; i++) {
    const wx = i * GRID_MINOR_UNIT - mapMeta.ox;
    const top = worldToOverlay(wx, wMaxZ), bot = worldToOverlay(wx, wMinZ);
    if (!top || !bot) continue;
    oc.strokeStyle = 'rgba(' + theme('--no-green-rgb') + ((i % GRID_LINES_PER_MAJOR === 0) ? ', 0.30)' : ', 0.10)');
    oc.beginPath(); oc.moveTo(top.cx, top.cy); oc.lineTo(bot.cx, bot.cy); oc.stroke();
  }
  // Horizontal lines (constant world Z).
  for (let i = iMinZ; i <= iMaxZ; i++) {
    const wz = mapMeta.oy - i * GRID_MINOR_UNIT;
    const left = worldToOverlay(wMinX, wz), right = worldToOverlay(wMaxX, wz);
    if (!left || !right) continue;
    oc.strokeStyle = 'rgba(' + theme('--no-green-rgb') + ((i % GRID_LINES_PER_MAJOR === 0) ? ', 0.30)' : ', 0.10)');
    oc.beginPath(); oc.moveTo(left.cx, left.cy); oc.lineTo(right.cx, right.cy); oc.stroke();
  }

  // Major-line labels — the same digits/letter gridLabel() would emit for a point on that line.
  // Pinned to the CANVAS edge (not r.dx/r.dy, imgRect()'s zoom=1 letterbox offset): that offset
  // only matches the map's actual rendered edge at zoom=1/pan=0, so anchoring labels to it made
  // them drift inward off the true panel edge at any other zoom/pan — worst at the default zoom
  // (4x) and most visible in a split pane, where letterboxing differs more from full view's.
  // Pinning to the canvas edge keeps them glued to the pane's true top/left regardless.
  oc.fillStyle = theme('--no-grid-label');
  oc.font = '22px "Courier New", monospace';
  oc.textBaseline = 'top';
  for (let i = iMinX - (iMinX % GRID_LINES_PER_MAJOR); i <= iMaxX; i += GRID_LINES_PER_MAJOR) {
    if (i < iMinX) continue;
    const p = worldToOverlay(i * GRID_MINOR_UNIT - mapMeta.ox, wMaxZ);
    if (p) oc.fillText(String(i / GRID_LINES_PER_MAJOR), p.cx + 2, 4);
  }
  // 'top' baseline + a few px below the line itself (not 'middle' centred ON it) — a letter
  // straddling its own gridline reads ambiguously as to which row it's naming.
  oc.textBaseline = 'top';
  for (let i = iMinZ - (iMinZ % GRID_LINES_PER_MAJOR); i <= iMaxZ; i += GRID_LINES_PER_MAJOR) {
    if (i < iMinZ) continue;
    const p = worldToOverlay(wMinX, mapMeta.oy - i * GRID_MINOR_UNIT);
    if (p) oc.fillText(String.fromCharCode(65 + i / GRID_LINES_PER_MAJOR), 4, p.cy + 2);
  }

  // Minor-square labels, centred in each square's column/row and inset past the major labels. Each
  // edge keeps clear of the other's labels, so the top-left corner holds neither.
  // Named by gridLabel() at the square's centre, so the text is exactly what GRID/CURSOR read
  // there — a point on the line itself would floor into whichever square float error picks.
  const o = worldToOverlay(0, 0), e = worldToOverlay(GRID_MINOR_UNIT, 0);
  if (o && e && Math.abs(e.cx - o.cx) >= GRID_MINOR_LABEL_PX) {
    const centre = (i, j) => gridLabel((i + 0.5) * GRID_MINOR_UNIT - mapMeta.ox,
                                       mapMeta.oy - (j + 0.5) * GRID_MINOR_UNIT, mapMeta);
    oc.font = '14px "Courier New", monospace';
    oc.textAlign = 'center';
    oc.textBaseline = 'top';
    for (let i = iMinX; i < iMaxX; i++) {
      const p = worldToOverlay((i + 0.5) * GRID_MINOR_UNIT - mapMeta.ox, wMaxZ);
      if (p && p.cx >= 56 && p.cx <= viewSize.w) oc.fillText(centre(i, iMinZ).slice(2), p.cx, 30);
    }
    oc.textAlign = 'left';
    oc.textBaseline = 'middle';
    for (let j = iMinZ; j < iMaxZ; j++) {
      const p = worldToOverlay(wMinX, mapMeta.oy - (j + 0.5) * GRID_MINOR_UNIT);
      if (p && p.cy >= 52 && p.cy <= viewSize.h) oc.fillText(centre(iMinX, j).slice(0, 2), 26, p.cy);
    }
  }
  oc.restore();
}

// Pilot-placed waypoints/route (issue #38) — a dashed line through the active route in order, plus
// a small numbered marker per waypoint. Drawn right after the grid: navigational chrome the pilot
// plans against, same "under icons, above map image" layer. The current "next" waypoint (the one
// the WPT page's readout is tracking) is drawn brighter so the map alone shows which one it is;
// everything before it (index < nextIndex) is already flown, drawn dim gray — a waypoint carries no
// "reached" flag of its own (WptRoute's nextIndex is a plain progress COUNT, not a per-waypoint
// state — same reasoning the reorder/delete fix relies on), so "reached" here is just index < nextIndex.
// Nuclear exclusion zones (lastData.xz, FactionHQ.GetExclusionZones) — the in-game map's orange
// ring + translucent disc, shown from a nuke's launch until it detonates.
function drawExclusionZones() {
  if (!Array.isArray(lastData.xz) || !lastData.xz.length) return;
  const nukeRgb = theme('--no-nuclear-orange-rgb');
  oc.save();
  oc.lineWidth = 4;
  oc.strokeStyle = 'rgb(' + nukeRgb + ')';
  oc.fillStyle = 'rgba(' + nukeRgb + ', 0.35)';
  for (const z of lastData.xz) {
    // Half of z.r: DynamicMap.DisplayExclusionZone scales a unit-sized sprite by the radius, so the
    // in-game ring's DIAMETER is z.r. The zone itself (what the AI autopilot avoids) is the full z.r.
    const c = worldToOverlay(z.x, z.z), e = worldToOverlay(z.x + z.r / 2, z.z);
    if (!c || !e) continue;
    oc.beginPath();
    oc.arc(c.cx, c.cy, Math.abs(e.cx - c.cx), 0, Math.PI * 2);
    oc.fill();
    oc.stroke();
  }
  oc.restore();
}

function drawWaypoints() {
  if (!waypointRoute || !waypointRoute.waypoints.length) return;
  const pts = waypointRoute.waypoints.map(w => Object.assign({}, w, worldToOverlay(w.x, w.z)));
  oc.save();
  oc.setLineDash([6, 5]);
  oc.lineWidth = 1.5;
  // Segment coloring is WptRoute.segmentReached (wpt-route.js, pure + tested) — the off-by-one this
  // pins down (grabbing the wrong end of the segment leading INTO "next") was a real shipped bug.
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.cx == null || b.cx == null) continue;
    oc.strokeStyle = WptRoute.segmentReached(i, waypointRoute.nextIndex) ? theme('--no-reached-gray') : theme('--no-route-cyan');
    oc.beginPath();
    oc.moveTo(a.cx, a.cy);
    oc.lineTo(b.cx, b.cy);
    oc.stroke();
  }
  oc.setLineDash([]);
  pts.forEach((p, i) => {
    if (!onScreen(p, 48)) return;
    const state = WptRoute.waypointMarkerState(i, waypointRoute.nextIndex);   // pure + tested, wpt-route.js
    const next = state === 'next';
    const color = next ? theme('--no-amber') : state === 'reached' ? theme('--no-reached-gray') : theme('--no-route-cyan');
    const r = next ? 6 : 4;
    oc.strokeStyle = color;
    oc.beginPath();
    oc.arc(p.cx, p.cy, r, 0, Math.PI * 2);
    oc.globalAlpha = next ? 0.45 : 0.3;
    oc.lineWidth = next ? 5 : 3;
    oc.stroke();
    oc.globalAlpha = 1;
    oc.fillStyle = color;
    oc.beginPath();
    oc.arc(p.cx, p.cy, r, 0, Math.PI * 2);
    oc.fill();
    oc.font = '13px "Courier New", monospace';
    oc.textBaseline = 'bottom';
    oc.fillText(p.name ? (i + 1) + ' ' + p.name : String(i + 1), p.cx + 8, p.cy - 4);
    navHitTargets.push({ cx: p.cx, cy: p.cy, r: r + HIT_PAD, kind: 'waypoint', index: i });
  });
  oc.restore();
}

function drawSteerPoints() {
  if (!steerPoints.length) return;
  oc.save();
  // Drawn before the markers and regardless of either end being on screen, so the line still points
  // the way when the steer point is off the visible map.
  const guiding = !waypointRoute && lastData.world && steerPoints.find(function (point) { return point.id === activeSteerPointId; });
  if (guiding) {
    const from = worldToOverlay(lastData.world.x, lastData.world.z), to = worldToOverlay(guiding.x, guiding.z);
    if (from && to) {
      oc.setLineDash([6, 5]);
      oc.lineWidth = 1.5;
      oc.strokeStyle = theme('--no-amber');
      oc.beginPath();
      oc.moveTo(from.cx, from.cy);
      oc.lineTo(to.cx, to.cy);
      oc.stroke();
      oc.setLineDash([]);
    }
  }
  steerPoints.forEach(function (point, i) {
    const p = worldToOverlay(point.x, point.z);
    if (!p || !onScreen(p, 48)) return;
    const active = !waypointRoute && point.id === activeSteerPointId;
    const color = active ? theme('--no-amber') : theme('--no-green');
    const r = active ? 7 : 5;
    oc.strokeStyle = color;
    oc.lineWidth = active ? 3 : 2;
    oc.beginPath();
    oc.moveTo(p.cx, p.cy - r);
    oc.lineTo(p.cx + r, p.cy);
    oc.lineTo(p.cx, p.cy + r);
    oc.lineTo(p.cx - r, p.cy);
    oc.closePath();
    oc.stroke();
    oc.fillStyle = color;
    oc.font = '13px "Courier New", monospace';
    oc.textBaseline = 'bottom';
    oc.fillText(point.name ? 'S' + (i + 1) + ' ' + point.name : 'S' + (i + 1), p.cx + 10, p.cy - 4);
    navHitTargets.push({ cx: p.cx, cy: p.cy, r: r + HIT_PAD, kind: 'steerpoint', id: point.id });
  });
  oc.restore();
}

// Re-derives pan so the given world point sits at the canvas centre, then clamps to the map's
// edges — the shared math behind both follow modes below (player-follow and TRACK ON MAP).
function centerOn(wx, wz) {
  const b = worldToBase(wx, wz);
  if (!b) return;
  view.panX = -(b.x - viewSize.w  / 2) * view.zoom;
  view.panY = -(b.y - viewSize.h / 2) * view.zoom;
  clampPan();
}

// ── Drawing ──────────────────────────────────────────────────────────────────────
function drawOverlay() {
  if (!viewActive || disposed) return;
  // A DPR change can arrive with no resize this page can see (see appliedDpr), so it is re-checked
  // here; resizeOverlay redraws at the new density.
  if (currentDpr() !== appliedDpr) { resizeOverlay(); return; }
  if (!viewSize.w || !viewSize.h) return;
  oc.clearRect(0, 0, viewSize.w, viewSize.h);
  hitTargets.length = 0;
  navHitTargets.length = 0;
  if (!lastData || !mapMeta) return;

  // Follow mode: re-derive pan each frame so the followed point stays centred. clampPan then keeps
  // the map edges honest, so near a border the followed point drifts off-centre instead of exposing
  // blank background — same as the in-game map. TRACK ON MAP (an extension's SetSelectedUnitTrack)
  // takes priority over the player-follow below — the two are mutually exclusive by construction
  // (engaging track already dropped followPlayer in renderFrame), this just picks which point to
  // read. A selected unit that's briefly missing from lastData.contacts (datalink gap) simply isn't
  // found this frame — the view holds still rather than snapping, and resumes once it reappears.
  // A LOCATE ON MAP center comes first: it drops FLW (directly, not through setFollow, which would
  // redraw from inside this draw) so the player-follow below doesn't pull the view straight back,
  // and zooms in from full extent, where there is nothing to pan. A unit with no live contact
  // this frame gets no center; the request is spent either way rather than jumping later.
  if (centerPending) {
    centerPending = false;
    const located = lastData.selectedUnitId && lastData.contacts
      && lastData.contacts.find(function(u) { return u.id === lastData.selectedUnitId; });
    if (located) {
      if (followPlayer) { followPlayer = false; source.emitFollow(false); }
      if (view.zoom <= MIN_ZOOM) view.zoom = clampZoom(DEFAULT_ZOOM);
      centerOn(located.x, located.z);
      savePersistedView();
    }
  }
  if (trackingSelectedUnit && lastData.selectedUnitId && view.zoom > MIN_ZOOM && lastData.contacts) {
    const tracked = lastData.contacts.find(function(u) { return u.id === lastData.selectedUnitId; });
    if (tracked) centerOn(tracked.x, tracked.z);
  } else if (followPlayer && view.zoom > MIN_ZOOM && lastData.world) {
    centerOn(lastData.world.x, lastData.world.z);
  }

  // Blit the map sprite into the canvas under the same transform the icons use, so the map and
  // icons share one coordinate system and can never drift apart when zoomed or panned.
  if (mapImg.complete && mapImg.naturalWidth > 0) {
    const r = imgRect();
    const tl = viewTransform(r.dx, r.dy);
    oc.save();
    oc.globalAlpha = 0.92;   // preserves the map's former CSS opacity
    oc.drawImage(mapImg, tl.x, tl.y, r.dw * view.zoom, r.dh * view.zoom);
    oc.restore();
  }

  // Coordinate grid under the icons, same layer as the RWR spokes.
  drawGrid();
  drawExclusionZones();

  // Pilot-placed waypoints/route (issue #38) — same layer as the grid.
  drawWaypoints();
  drawSteerPoints();

  // Radar-warning spokes under the icons (icons stay readable on top).
  drawRwrLines();
  drawJamLines();

  // Other units first, so the player's icon and label sit on top.
  if (lastData.contacts) {
    for (const u of lastData.contacts) {
      // Neutral units (no faction, the white dots) are never drawn: the game won't lock them, and
      // where they cluster on a site they bury the targetable units under clutter.
      if (u.f === 0) continue;
      const p = worldToOverlay(u.x, u.z);
      if (!onScreen(p, 48)) continue;
      ensureIconImage(u.t);
      const typeOv = typeColors[u.t];
      const typeHex = typeOv && (typeOv.f == null || typeOv.f === u.f) ? typeOv.hex : null;
      const fc = factionColors || themeFactionColors();
      const baseHex = u.sq ? themeHex('--no-squad-rgb') : (typeHex || fc[u.f] || fc[0]);
      const hex = u.ex ? dimHex(baseHex, EXCLUDED_DIM) : baseHex;
      oc.globalAlpha = ICON_ALPHA * (u.st ? STALE_ALPHA : 1);
      oc.globalCompositeOperation = 'screen';
      const r = drawIcon(u.t, hex, p.cx, p.cy, u.h, u.o, iconBase(), u.s);
      oc.globalCompositeOperation = 'source-over';
      oc.globalAlpha = 1;
      const idOv = idColors[u.id];
      if (idOv) drawStatusRing(p.cx, p.cy, r, idOv.hex);
      if (u.tg) { drawTargetBox(p.cx, p.cy, r + 4); pendingSel.delete(u.id); }   // telemetry confirms selection
      if (u.jm) drawJamGlyph(p.cx, p.cy, r);
      // Pilot name label, gated by MAP CFG's "SHOW PLAYER NAMES" toggle, and only for a unit that
      // actually has a pilot — u.pn is already empty for an AI-flown aircraft (TelemetryReader.
      // BuildUnits), so no separate friend/foe or player/AI check is needed here.
      if (lastData.showPlayerNames && u.pn) {
        oc.font = '13px "Courier New", monospace';
        oc.textAlign = 'center';
        oc.textBaseline = 'bottom';
        oc.fillStyle = hex;
        oc.fillText(u.pn, p.cx, p.cy - r - 4);
        oc.textAlign = 'left';
      }
      // Hover detail lines: the same HDG/SPD/ALT a locked target already shows in TGP, gated by the
      // same u.hd ("HasDetail" — aircraft/missile, not stale) TgpOverlay uses. Unlike TGP's fixed
      // panel, a hover tooltip has no dedicated slot to fill, so a contact with no detail (whether
      // non-aircraft or simply stale) just gets no extra lines, rather than a "-" placeholder for
      // fields it was never going to show real numbers for. sp/al arrive pre-formatted (UnitConverter.
      // SpeedReading/AltitudeReading — unit-system-aware); heading is plain degrees, so it's fine to
      // round client-side. One field per line (rather than one packed line) so each stays readable
      // at the tooltip's small font size.
      const detail = u.hd
        ? 'HDG ' + Math.round(((u.h % 360) + 360) % 360) + '°\nSPD ' + u.sp + '\nALT ' + u.al
        : null;
      // selectable: false for a unit the TGT filters exclude (u.ex), which the game refuses to lock
      // (CommandDispatcher.TrySelectTarget). It keeps its hover tooltip but must not win a
      // tap-select (map-hit.js).
      hitTargets.push({ cx: p.cx, cy: p.cy, r: r + HIT_PAD, label: u.t, color: hex, id: u.id, tg: !!u.tg, detail,
                        selectable: !u.ex });
    }
  }

  // Player plane (kept green regardless of faction colors), drawn and hit-tested last = on top.
  // Never culled (issue #65): pinned to the nearest canvas edge instead of vanishing when the
  // aircraft/carrier sits past what EDGE_MARGIN_FRAC's pan/cursor slack can bring back on screen.
  const rawPos = worldToOverlay(lastData.world.x, lastData.world.z);
  if (rawPos) {
    const edgePad = iconBase() / 2 + 4;
    const pos = {
      cx: Math.max(edgePad, Math.min(viewSize.w - edgePad, rawPos.cx)),
      cy: Math.max(edgePad, Math.min(viewSize.h - edgePad, rawPos.cy)),
    };
    // The player's own icon is the one exception to ICON_ALPHA: fully opaque, so the pilot's own
    // position stays the most solid mark on the screen even where contacts overlap it. `screen`
    // still applies, so it lightens those contacts instead of hiding them.
    oc.globalAlpha = 1;
    oc.globalCompositeOperation = 'screen';
    const pr = drawIcon(lastData.name, themeHex('--no-green-rgb'), pos.cx, pos.cy, lastData.hdg, lastData.iconOrient, iconBase(), lastData.iconScale);
    oc.globalCompositeOperation = 'source-over';
    oc.globalAlpha = 1;
    if (lastData.pjm) drawJamGlyph(pos.cx, pos.cy, pr);
    hitTargets.push({ cx: pos.cx, cy: pos.cy, r: pr + HIT_PAD, label: lastData.name, color: theme('--no-green') });
  }

  // Incoming-missile triangles last = on top of everything (most urgent cue).
  drawMissiles();

  // Click-to-select feedback: a brief fading ring on the just-selected unit. Anchored by id so
  // it stays on the contact as the view pans/follows. The persistent confirmation is the target
  // box, which appears once the game echoes the selection back in the next telemetry frame.
  if (clickFlash) {
    const now = performance.now();
    if (now >= clickFlash.until) { clickFlash = null; }
    else {
      for (let i = 0; i < hitTargets.length; i++) {
        if (hitTargets[i].id === clickFlash.id) {
          const t = hitTargets[i];
          oc.save();
          oc.globalAlpha = Math.max(0, (clickFlash.until - now) / 450);
          oc.strokeStyle = theme('--no-pure-white');
          oc.lineWidth   = 2;
          oc.beginPath();
          oc.arc(t.cx, t.cy, t.r + 6, 0, Math.PI * 2);
          oc.stroke();
          oc.restore();
          break;
        }
      }
    }
  }

  // Extension-driven "locate on map" highlight (docs/atc-extension-support.md item 3) — a
  // persistent dashed ring on whichever unit SharedSelection currently names, id-anchored like
  // clickFlash above but never fades (an extension clears it explicitly, by sending id 0, rather
  // than this timing out). Deliberately not drawn if the unit isn't in hitTargets this frame (off
  // screen or no longer a live contact) rather than guessing a stale position. Centering is
  // drawOverlay's follow section's job (LOCATE ON MAP once, TRACK ON MAP continuously). Extension →
  // MAP only; see the doc for why MAP's own click isn't wired to drive this.
  if (lastData.selectedUnitId) {
    for (let i = 0; i < hitTargets.length; i++) {
      if (hitTargets[i].id !== lastData.selectedUnitId) continue;
      const t = hitTargets[i];
      oc.save();
      oc.strokeStyle = theme('--no-amber');
      oc.lineWidth = 2;
      oc.setLineDash([4, 4]);
      oc.beginPath();
      oc.arc(t.cx, t.cy, t.r + 8, 0, Math.PI * 2);
      oc.stroke();
      oc.restore();
      break;
    }
  }

  // Waypoint placement feedback: a brief fading ring where the pilot just long-pressed. Screen-px
  // anchored (not id-anchored like clickFlash) since a fresh waypoint has no hitTargets entry.
  if (wptFlash) {
    const now = performance.now();
    if (now >= wptFlash.until) { wptFlash = null; }
    else {
      oc.save();
      oc.globalAlpha = Math.max(0, (wptFlash.until - now) / 450);
      oc.strokeStyle = theme('--no-amber');
      oc.lineWidth   = 2;
      oc.beginPath();
      oc.arc(wptFlash.cx, wptFlash.cy, 14, 0, Math.PI * 2);
      oc.stroke();
      oc.restore();
    }
  }

  // The PAD cursor is NOT drawn here — it's #soi-cursor, its own element (pad-cursor.js). Slewing it
  // would otherwise force this whole function per frame just to shift a 24px mark.
}

// Drives the click-flash fade between telemetry frames (which only arrive ~10 Hz).
let clickFlash = null;
function pumpFlash() { if (!clickFlash) return; requestDraw(); scheduleFrame(pumpFlash); }
function flashSelect(id) { if (!viewActive || disposed) return; clickFlash = { id: id, until: performance.now() + 450 }; scheduleFrame(pumpFlash); }

// Missiles flash faster than the data rate, so while any are inbound we redraw on a ~20 fps
// timer (the sine reads performance.now(), so it stays smooth); it self-stops once the feed
// clears or the mission ends. Timer-driven (like RwrPage) rather than a perpetual rAF loop.
let threatTimer = null;
function ensureThreatAnimation() {
  const active = viewActive && !disposed && lastData && Array.isArray(lastData.mw) && lastData.mw.length;
  if (active && !threatTimer) {
    threatTimer = setInterval(function() {
      if (lastData && Array.isArray(lastData.mw) && lastData.mw.length) requestDraw();
      else { clearInterval(threatTimer); threatTimer = null; }
    }, 50);
  } else if (!active && threatTimer) {
    clearInterval(threatTimer); threatTimer = null;
  }
}

// ── Image load / error ─────────────────────────────────────────────────────────
// The captured map image is produced asynchronously on the server, so it can lag the first
// telemetry frame that reports map.valid (and a mission/map change re-captures it). So on error we
// retry — while a mission is active — until the image loads, cache-busting each attempt. While
// mapMeta is set (telemetry has already confirmed a real mission/map), an early 404 retries
// silently in the background instead of flashing NO SIGNAL back on — renderFrame already cleared
// it the moment telemetry confirmed the mission, and the image itself is a slower, separate
// asset lagging behind that same confirmed-valid state, not a sign the connection dropped.
let mapRetryTimer = null, mapRetries = 0;
const MAP_MAX_RETRIES = 30;   // ~24 s at 800 ms — covers a slow capture, then gives up
function setNoSignal(on) { document.getElementById('map-missing').style.display = on ? 'block' : 'none'; }
mapImg.onerror = function() {
  if (!viewActive || disposed) return;
  mapImg.classList.add('missing');
  if (!mapMeta) setNoSignal(true);   // no confirmed mission yet — a real "nothing to show" state
  if (mapMeta && !mapRetryTimer && mapRetries < MAP_MAX_RETRIES) {
    mapRetryTimer = setTimeout(function() {
      mapRetryTimer = null;
      if (mapMeta && viewActive && !disposed) { mapRetries++; mapImg.src = '/map?t=' + Date.now(); }
    }, 800);
  }
};
mapImg.onload = function() {
  if (disposed) return;
  if (mapRetryTimer) { clearTimeout(mapRetryTimer); mapRetryTimer = null; }
  mapRetries = 0;
  mapImg.classList.remove('missing');
  setNoSignal(false);
  resizeOverlay();
};

// ── Frame rendering (driven by TelemetrySource) ──────────────────────────────────
let mapWasValid = false;
let drawPending = false;
function requestDraw() {
  if (drawPending || !viewActive || disposed) return;
  drawPending = true;
  scheduleFrame(function() {
    drawPending = false;
    drawOverlay();
  });
}

// A real telemetry frame arrived — render the map + HUD. The provider slices were already derived
// and posted up to the shell by the source; this is purely the local render.
function renderFrame(d) {
  if (disposed) return;
  // TRACK ON MAP edge-trigger: engaging drops FLW (same "drops the FLW state" the checkbox
  // promises), same as pressing the FLW key would; disengaging just stops re-centring, it doesn't
  // restore FLW.
  if (d.selectedUnitTrack && !trackingSelectedUnit) {
    trackingSelectedUnit = true;
    if (followPlayer) setFollow(false);
  } else if (!d.selectedUnitTrack && trackingSelectedUnit) {
    trackingSelectedUnit = false;
  }
  if (d.selectedUnitCenter !== centerSeq) {
    if (centerSeq !== null) centerPending = true;
    centerSeq = d.selectedUnitCenter;
  }
  lastData = d;
  if (!viewActive) return;
  ensureIconImage(d.name);
  if (d.colors) {
    factionColors = { 0: d.colors.n, 1: d.colors.f, 2: d.colors.e };
    typeColors = d.colors.types || {};
    idColors = d.colors.ids || {};
  }

  if (d.map && d.map.valid) {
    // rw/rh (issue #65): the mission's real reachable extent, which can run past w/h, the smaller
    // square the minimap IMAGE was captured at (see server-side MapReachW/H). Falls back to w/h
    // when the server sends no mapReach block (older frame, dev harness mock).
    const reach = d.mapReach || {};
    mapMeta = { w: d.map.w, h: d.map.h, ox: d.map.ox, oy: d.map.oy,
                rw: reach.w || d.map.w, rh: reach.h || d.map.h };
    // A valid frame means a real mission/map exists — clear NO SIGNAL now rather than waiting on
    // mapImg's own onload. That image is a slower, separate asset (captured async server-side,
    // see the retry loop below); gating the placeholder on it instead of on telemetry left NO
    // SIGNAL showing for a few extra seconds after a normal boot even once real data had arrived.
    setNoSignal(false);
    // The game's map image becomes available shortly after the mission loads; refresh once (the
    // onerror retry covers the case where the capture isn't ready yet at this first attempt).
    if (!mapWasValid) {
      mapWasValid = true;
      mapRetries = 0;
      if (mapRetryTimer) { clearTimeout(mapRetryTimer); mapRetryTimer = null; }
      mapImg.src = '/map?t=' + Date.now();
      document.getElementById('map-panel').classList.add('has-map');
      // A freshly-loaded map (split pane / reload) or a new mission after the no-signal reset adopts
      // the persisted FLW + ZOOM here, and setFollow reports it up so the shell paints the chip.
      loadPersistedView();
      setFollow(followPlayer);
      setGrid(gridOn);
    }
  }

  updateHUD(d);
  requestDraw();
  ensureThreatAnimation();   // start/keep the missile-flash loop while any missile is inbound
}

// A no-mission ping. didEnd is true on the mission→no-mission transition, so wipe the view once;
// every ping shows NO SIGNAL (idempotent).
function handleNoMission(didEnd) {
  if (disposed) return;
  if (didEnd) clearViewState();
  setNoSignal(true);
}

// The single telemetry provider for the whole MFD: it owns /stream, derives the per-page slices,
// and broadcasts them up — including the connection status, which the shell renders on MAIN (MAP
// itself has no status readout). We just render the frames it hands back; connect() is
// called from init.
const source = new TelemetrySource({ onFrame: renderFrame, onNoMission: handleNoMission });

// A shell mounts its own permanent connection owner (mapFrame in classic, the telemetry tap in
// F-35 — docs/mfd-shared-telemetry-connection.md) and can have several MAP panes/portals besides.
// Every one of those used to open its own /stream, and each is a connection the browser holds
// open for the page's whole lifetime — a handful of them can exhaust the ~6-per-origin limit
// HTTP/1.1 browsers enforce, stranding the map image and icon fetches in an unresolvable queue.
// RELAY_MODE panes/portals never connect; they render from the
// 'map-frame' messages the owner's TelemetrySource already posts up (see telemetry-source.js),
// relayed on by the shell the same way every other per-page slice already is.
const RELAY_MODE = new URLSearchParams(location.search).has('relay');

// Wipe the view when a mission/map exits, so stale data never lingers on screen. The matching
// "everything is empty" broadcast to the shell is the source's job (_emitEmpties); NO SIGNAL is
// set by handleNoMission, which calls this.
function clearViewState() {
  lastData = null;
  mapMeta = null;
  if (threatTimer) { clearInterval(threatTimer); threatTimer = null; }   // stop the missile-flash loop
  cursor.reset();   // no cursor across a mission boundary
  mapWasValid = false;
  view.zoom = 1; view.panX = 0; view.panY = 0;   // next mission starts at full extent
  followPlayer = false;                           // follow resets for the next mission
  trackingSelectedUnit = false;                   // ditto for TRACK ON MAP
  centerPending = false;                          // and for a LOCATE ON MAP center not yet drawn
  oc.clearRect(0, 0, viewSize.w, viewSize.h);
  document.getElementById('map-panel').classList.remove('has-map');
  mapImg.src = '/map?t=' + Date.now();   // 404 now → falls back to the placeholder

  document.getElementById('grid-bar').className = 'mfd-chip empty';
  cursorBar.className = 'mfd-chip empty';
  jamBar.className = 'mfd-chip mfd-chip-jammed empty';
}

// ── HUD ──────────────────────────────────────────────────────────────────────────
// MAP's own on-map chrome: the GRID chip (bottom-right — the current grid square). Every other
// telemetry slice (status / loadout / cm / tgp / targets / rwr / mw / avn) is derived and
// broadcast to the shell by TelemetrySource._emit — the dedicated MFD pages render those. This one
// is the exception both ways: it is drawn here from the raw frame, AND emitted (as part of
// 'mapinfo') for shell chrome that shows no map — the F-35's master strip. The two derive the same
// value independently; neither reads the other.
function updateHUD(d) {
  const gridText = gridLabel(d.world.x, d.world.z, mapMeta);
  gridBar.textContent = 'GRID: ' + gridText;
  gridBar.className = 'mfd-chip';
  jamBar.className = 'mfd-chip mfd-chip-jammed' + (d.pjam ? '' : ' empty');
}

// CURSOR chip (below GRID) — the grid square under whichever pointer is currently active: the
// mouse (mapPanel's mousemove, below) or the PAD cursor (pad-cursor.js's onMove, wired at the
// bottom of this file). Both funnel through here so there's one place that shows/hides it, rather
// than each source tracking its own visibility. sx===null hides it (no active pointer this tick).
function updateCursorChip(sx, sy) {
  if (sx == null || !mapMeta) { cursorBar.className = 'mfd-chip empty'; return; }
  const w = overlayToWorld(sx, sy);
  if (!w) { cursorBar.className = 'mfd-chip empty'; return; }
  cursorBar.textContent = 'CURSOR: ' + gridLabel(w.x, w.z, mapMeta);
  cursorBar.className = 'mfd-chip';
}

// ── Map zoom / pan ───────────────────────────────────────────────────────────────
function resetView() { view.zoom = 1; view.panX = 0; view.panY = 0; setFollow(false); }

// Toggle follow mode (keyboard F or the MFD's FLW key). The on-screen badge is a status
// indicator only — drawOverlay does the centring.
function setFollow(on) {
  followPlayer = on;
  savePersistedView();
  drawOverlay();
  source.emitFollow(on);   // mirror the follow state up to the shell, which renders the FOLLOW chip
}
window.addEventListener('keydown', function(e) {
  if ((e.key === 'f' || e.key === 'F') && mapMeta) setFollow(!followPlayer);
});

// Toggle the coordinate grid overlay (the MFD's GRID key). Twin of setFollow above (issue #41).
function setGrid(on) {
  gridOn = on;
  savePersistedView();
  drawOverlay();
  source.emitGrid(on);   // mirror the grid state up to the shell, which lights the GRID label
}

// ── Map gestures (mouse + touch) ──────────────────────────────────────────────────
// One pointer set drives pan, pinch-zoom, and tap-select so single-finger and two-finger
// gestures never fight each other.
const pointers = new Map();          // active pointerId -> {x,y}
let panId = null, lastX = 0, lastY = 0;
let pinching = false, pinchStartDist = 0, pinchStartZoom = 1;
let gestureMoved = false, downX = 0, downY = 0;
// Touch taps are imprecise (fat finger), so a tap-select reaches this many extra px beyond an
// icon's hit circle and grabs the nearest contact in range. Mouse clicks stay pixel-precise.
const TOUCH_HIT_PAD = 22;
let lastPointerType = 'mouse';

// ── Waypoint placement (long-press, issue #38) ────────────────────────────────────
// Long-press (mouse hold, touch hold, or the PAD cursor's onHold above) drops a waypoint at that
// world position into the active route — same LONG_MS/longFired arbitration tgt.js's filter cells
// use, so a fired long-press never also reads as target-select (the click handler below guards on
// it). Armed on every single-pointer pointerdown, cancelled the moment gestureMoved flips true
// (>4px real movement) or a second pointer joins (a pinch is starting, not a hold).
const WPT_LONG_MS = 500;
let longPress = null;   // { pointerId, fired, timer }
function clearLongPress() { if (longPress) { clearTimeout(longPress.timer); longPress = null; } }
function armLongPress(pointerId, clientX, clientY) {
  clearLongPress();
  longPress = { pointerId: pointerId, fired: false, timer: null };
  longPress.timer = setTimeout(function() {
    if (!longPress || longPress.pointerId !== pointerId || gestureMoved || pointers.size !== 1) { longPress = null; return; }
    longPress.fired = true;
    const rect = overlay.getBoundingClientRect();
    const reach = lastPointerType === 'touch' ? TOUCH_HIT_PAD : 0;
    placeNavigationPointAt(clientX - rect.left, clientY - rect.top, reach);
  }, WPT_LONG_MS);
}
let wptFlash = null;   // brief confirmation ring at a just-placed/removed waypoint (screen px)
function pumpWptFlash() { if (!wptFlash) return; requestDraw(); scheduleFrame(pumpWptFlash); }
function flashWaypoint(cx, cy) { if (!viewActive || disposed) return; wptFlash = { cx: cx, cy: cy, until: performance.now() + 450 }; scheduleFrame(pumpWptFlash); }

// Nearest placed waypoint/steer point within reach of (px,py), or null — same "nearest in reach"
// shape as selectAt below, against navHitTargets (drawWaypoints/drawSteerPoints) instead of
// hitTargets.
function pickNavPointAt(px, py, pad) {
  let hit = null, bestD2 = Infinity;
  for (let i = 0; i < navHitTargets.length; i++) {
    const t = navHitTargets[i];
    const dx = px - t.cx, dy = py - t.cy, d2 = dx * dx + dy * dy;
    const reach = t.r + pad;
    if (d2 <= reach * reach && d2 < bestD2) { bestD2 = d2; hit = t; }
  }
  return hit;
}

// A long-press over empty map adds a waypoint (into the active route) or steer point (no active
// route — WaypointsStore.addNavigationPoint's own choice), same as before. A long-press landing ON
// an already-placed point instead REMOVES it — same gesture, so a pilot who overshoots a spot can
// immediately hold again to undo it rather than hunting for a separate delete control.
function placeNavigationPointAt(sx, sy, pad) {
  if (!mapMeta) return;
  const hit = pickNavPointAt(sx, sy, pad || 0);
  if (hit) {
    flashWaypoint(hit.cx, hit.cy);   // immediate — purely cosmetic, no server round trip needed
    drawOverlay();
    const removed = hit.kind === 'waypoint'
      ? WaypointsStore.removeWaypoint(hit.index)
      : WaypointsStore.deleteSteerPoint(hit.id);
    removed.then(function () { refreshWaypointRoute(); drawOverlay(); });
    return;
  }
  const w = overlayToWorld(sx, sy);
  if (!w) return;
  flashWaypoint(sx, sy);
  drawOverlay();
  WaypointsStore.addNavigationPoint(w.x, w.z).then(function () { refreshWaypointRoute(); drawOverlay(); });
}
window.addEventListener('contextmenu', function(e) { e.preventDefault(); });   // long-press must not pop a menu

function pinchGeom() {
  const p = [...pointers.values()];
  return { dist: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y),
           mx: (p[0].x + p[1].x) / 2, my: (p[0].y + p[1].y) / 2 };
}

// Zoom to z1 while holding the world point currently at screen (sx, sy) fixed — the shared math
// behind wheel-zoom, pinch-zoom, and zoomStep (bezel/keybind zoom, issue #64). While following, the
// player (not sx/sy) is what stays fixed — drawOverlay's own re-centring handles that every frame.
function zoomAbout(z1, sx, sy) {
  const z0 = view.zoom;
  if (z1 === z0) return;
  if (followPlayer) { view.zoom = z1; savePersistedView(); clampPan(); drawOverlay(); return; }
  const ox = viewSize.w / 2, oy = viewSize.h / 2;
  // pan1 = d - (z1/z0)(d - pan0), with d = anchor − centre — holds the anchor's world point in place.
  view.panX = (sx - ox) - (z1 / z0) * ((sx - ox) - view.panX);
  view.panY = (sy - oy) - (z1 / z0) * ((sy - oy) - view.panY);
  view.zoom = z1;
  savePersistedView();
  clampPan();
  drawOverlay();
}

// Scroll to zoom toward the mouse pointer.
overlay.addEventListener('wheel', function(e) {
  if (!mapMeta) return;
  e.preventDefault();
  const rect = overlay.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;   // cursor in canvas px
  const z1 = clampZoom(view.zoom * Math.exp(-e.deltaY * 0.0015));
  zoomAbout(z1, sx, sy);
}, { passive: false });

// Pan (single pointer) and pinch-zoom (two pointers). Follow mode stays LOCKED: neither a
// pan-drag nor a pinch disengages it, matching the in-game followed map — only the FLW button /
// 'f' key toggles it. Arming pan no longer requires zoom > MIN_ZOOM (issue #65): EDGE_MARGIN_FRAC
// gives clampPan slack even at zoom 1, and clampPan itself is what actually enforces the limit —
// this only decides whether to listen for the drag at all.
overlay.addEventListener('pointerdown', function(e) {
  if (e.pointerType === 'mouse' && e.button === 2) return;   // right button = deselect (auxclick), never pan or long-press
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  downX = e.clientX; downY = e.clientY; gestureMoved = false;
  lastPointerType = e.pointerType || 'mouse';   // drives the tap-select reach (touch = fat finger)
  if (pointers.size === 2 && mapMeta) {                 // second finger → start a pinch
    clearLongPress();   // a pinch is starting, not a hold
    if (panId !== null) { try { overlay.releasePointerCapture(panId); } catch (_) {} panId = null; }
    const g = pinchGeom();
    pinching = true; pinchStartDist = g.dist; pinchStartZoom = view.zoom;
    return;
  }
  if (mapMeta) armLongPress(e.pointerId, e.clientX, e.clientY);
  if (mapMeta && !followPlayer) {
    panId = e.pointerId; lastX = e.clientX; lastY = e.clientY;
    overlay.setPointerCapture(e.pointerId);
  }
});
overlay.addEventListener('pointermove', function(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) gestureMoved = true;
  if (gestureMoved) clearLongPress();   // a real pan/pinch cancels a pending hold

  if (pinching && pointers.size >= 2 && mapMeta) {       // pinch-zoom about the finger midpoint
    e.preventDefault();
    if (pinchStartDist <= 0) return;
    const g = pinchGeom();
    const z1 = clampZoom(pinchStartZoom * (g.dist / pinchStartDist));
    const rect = overlay.getBoundingClientRect();
    zoomAbout(z1, g.mx - rect.left, g.my - rect.top);
    return;
  }
  if (e.pointerId === panId) {                            // single-finger / mouse pan
    view.panX += e.clientX - lastX;
    view.panY += e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    clampPan(); drawOverlay();
  }
}, { passive: false });
function dropPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinching = false;
  if (e.pointerId === panId) { try { overlay.releasePointerCapture(e.pointerId); } catch (_) {} panId = null; }
  // Only clear an UNFIRED long-press here — a fired one must survive into the 'click' handler below
  // (touch fires a synthetic click after pointerup) so it can suppress the tap-select outcome.
  if (longPress && longPress.pointerId === e.pointerId && !longPress.fired) clearLongPress();
}
overlay.addEventListener('pointerup', dropPointer);
overlay.addEventListener('pointercancel', dropPointer);
// Double-click empty map = reset to full view (a mouse affordance). Skip it entirely for touch:
// players tap rapidly to select stacked/nearby contacts, and a fat-finger double-tap on near-empty
// map would otherwise zoom all the way out mid-selection. Pinch still zooms out on touch. A
// double-click ON a contact is a selection gesture (two taps), so ignore it there too — otherwise
// selecting a unit would zoom out + drop FLW.
overlay.addEventListener('dblclick', function(e) {
  if (!mapMeta || lastPointerType === 'touch') return;
  const rect = overlay.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  for (let i = 0; i < hitTargets.length; i++) {
    const t = hitTargets[i];
    if (t.id == null) continue;
    const dx = mx - t.cx, dy = my - t.cy;
    if (dx * dx + dy * dy <= t.r * t.r) return;   // over a contact → not a reset
  }
  resetView();
});

// ── Hover-to-label ───────────────────────────────────────────────────────────────
// Icons are canvas pixels, so we hit-test the cursor against the per-frame hitTargets
// (positions are post-zoom/pan, so this stays correct at any view). Cursor-anchored. A contact with
// detail (hitTargets[].detail, from u.hd) adds stacked HDG/SPD/ALT lines under the type label.
const mapPanel = document.getElementById('map-panel');
mapPanel.addEventListener('mousemove', function(e) {
  // Touch has no hover: a tap emits a synthetic mousemove but never a mouseleave, so the label
  // would stick forever (even after the unit dies). Touch taps are select-only — mouse hovers label.
  if (lastPointerType === 'touch') { unitLabel.style.display = 'none'; updateCursorChip(null); return; }
  // Only a real movement counts: the browser also re-fires mousemove in place when the page changes under a still mouse.
  if (e.movementX || e.movementY) setPadMode(false);
  const box = overlay.getBoundingClientRect();
  mousePos = { x: e.clientX - box.left, y: e.clientY - box.top };
  if (panId !== null) { unitLabel.style.display = 'none'; updateCursorChip(null); return; }   // don't flicker while panning
  const rect = overlay.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  updateCursorChip(mx, my);
  let hit = null;
  for (let i = hitTargets.length - 1; i >= 0; i--) {   // topmost (last-drawn) first
    const t = hitTargets[i];
    const dx = mx - t.cx, dy = my - t.cy;
    if (dx * dx + dy * dy <= t.r * t.r) { hit = t; break; }
  }
  if (hit) {
    unitLabel.textContent   = hit.detail ? hit.label + '\n' + hit.detail : hit.label;
    unitLabel.style.color   = hit.color;   // match the hovered unit's icon color
    unitLabel.style.left    = mx + 'px';
    unitLabel.style.top     = my + 'px';
    unitLabel.style.display = 'block';
  } else {
    unitLabel.style.display = 'none';
  }
});
mapPanel.addEventListener('mouseleave', function() { mousePos = null; unitLabel.style.display = 'none'; updateCursorChip(null); });

// ── Tap-to-select (POC write path) ──────────────────────────────────────────────────
// A tap on a contact POSTs its id to /select; the mod targets it in-game. A tap only ever ADDS
// targets (removal is right-click / Cursor Deselect, deselectAt), so it picks the nearest
// NOT-yet-selected contact under the cursor: tapping an already-selected unit selects the next
// nearby one instead, and when every nearby contact is already selected the tap is a no-op. Taps that were really a pan/pinch
// (gestureMoved) are ignored, and the player icon has no id so it's never selectable.
//
// Selection state comes from each contact's tg flag (telemetry), but that lags a tap by ~100 ms.
// pendingSel optimistically marks a just-tapped id as selected until telemetry confirms it (the
// contact loop clears it on tg, and entries self-expire), so rapid taps advance through a stack
// instead of re-hitting the same unit.
// sendCommand(cmd, args) — POST /command — is provided by src/web/services/send-command.js (linked as
// a classic <script> before this module in map.html, so it's a plain global). Returns the raw
// fetch promise; the tap handler below reacts to r.ok and attaches its own .catch.

const pendingSel = new Map();   // id -> expiry ts
function isSelected(t) {
  if (t.tg) return true;
  const exp = pendingSel.get(t.id);
  if (exp === undefined) return false;
  if (performance.now() >= exp) { pendingSel.delete(t.id); return false; }
  return true;
}
// The NEAREST contact within reach (r + pad) of (px,py) whose selection state is `selected`, or
// null — the hit test selectAt and deselectAt share.
function nearestContact(px, py, pad, selected) {
  return MapHit.nearestContact(hitTargets, px, py, pad, selected, isSelected);
}

// Picks the NEAREST unselected contact within reach of (px,py) and selects it — the shared body
// behind a mouse click, a touch tap, and (docs/map-cursor.md) a Cursor Select press. "Within reach"
// scales with pad so a fat touch tap or a coarse HOTAS cursor need not be pixel-precise.
function selectAt(px, py, pad) {
  const hit = nearestContact(px, py, pad, false);
  if (!hit) return;   // nothing in reach, or everything in reach already selected → no-op (never deselects)
  pendingSel.set(hit.id, performance.now() + 1500);
  sendCommand('target.select', { id: hit.id })
    .then(function(r) { if (r.ok) flashSelect(hit.id); else pendingSel.delete(hit.id); })
    .catch(function() { pendingSel.delete(hit.id); });
}

// The removal twin of selectAt — the shared body behind a right-click and a Cursor Deselect press:
// drops the NEAREST selected contact within reach of (px,py).
// ponytail: no optimistic pending-deselect like pendingSel, so a second right-click inside the
// ~100 ms telemetry lag re-hits the same unit instead of advancing through a stack. Mirror
// pendingSel if players deselect stacked contacts that fast.
function deselectAt(px, py, pad) {
  const hit = nearestContact(px, py, pad, true);
  if (!hit) return;
  pendingSel.delete(hit.id);
  sendCommand('target.deselect', { id: hit.id }).catch(function() {});
}

// ── TGP slew (issue #103) ───────────────────────────────────────────────────────────
// Three ways to point the TGP at the map: the TGP Slew to Cursor keybind (slew-cursor, immediate),
// the SLEW bezel key (slew-toggle arms the map so the next click/tap/Cursor Select slews), and a
// grid keypad (slew-keypad — the key's hold or the TGP Slew Grid Entry keybind) that slews to the
// centre of a typed square. The shell lights SLEW while armed, off the 'slew' message.
let slewArmed = false;
function setSlewArmed(on) {
  if (on === slewArmed) return;
  slewArmed = on;
  source.emitSlew(on);
}
function slewTo(w) {
  sendCommand('tgp.slew', { wx: w.x, wz: w.z }).catch(function() {});
  setSlewArmed(false);
}
// Consumes a map press while armed. Returns true when it did.
function slewAt(sx, sy) {
  if (!slewArmed) return false;
  const w = overlayToWorld(sx, sy);
  if (w) slewTo(w);
  return true;
}
function slewToCursor() {
  const p = activePos();
  const w = p && overlayToWorld(p.x, p.y);
  if (w) slewTo(w);
}

// Keypad. The entry is two letters then two digits ("Ig69") and shows one tile set at a time: the
// map's own major letters, then A-J (the minor letter), then digits, so a tile that can't extend
// the entry into something on the map is never offered. The buffer is always a valid prefix.
let slewBuf = '';
function slewText() { return slewBuf.slice(0, 1).toUpperCase() + slewBuf.slice(1, 2).toLowerCase() + slewBuf.slice(2); }
function slewTile(label, key, disabled) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'kp-key';
  b.textContent = label;
  b.disabled = !!disabled;
  b.addEventListener('click', function() { slewPadKey(key); });
  return b;
}
function renderSlewPad(err) {
  const range = gridEntryRange(mapMeta);
  slewDisp.textContent = (slewText() + '____').slice(0, 4).split('').join(' ');
  slewDisp.classList.toggle('bad', !!err);
  slewErr.textContent = err || '';
  slewKeys.textContent = '';
  const step = slewBuf.length;
  const back = slewTile('⌫', 'BK', step === 0);
  if (step < 2) {
    const first = step === 0 ? range.z[0] : 0, last = step === 0 ? range.z[1] : 9;
    slewKeys.style.gridTemplateColumns = 'repeat(' + (last - first + 1 > 10 ? 7 : 5) + ', 1fr)';
    for (let i = first; i <= last; i++) slewKeys.appendChild(slewTile(String.fromCharCode(65 + i), String.fromCharCode(65 + i)));
    slewKeys.appendChild(back);
  } else {
    slewKeys.style.gridTemplateColumns = 'repeat(3, 1fr)';
    ['7', '8', '9', '4', '5', '6', '1', '2', '3'].forEach(function(d) { slewKeys.appendChild(slewTile(d, d, !slewDigitOk(d))); });
    slewKeys.appendChild(document.createElement('span'));
    slewKeys.appendChild(slewTile('0', '0', !slewDigitOk('0')));
    slewKeys.appendChild(back);
  }
  document.getElementById('slew-enter').disabled = step < 4;
}
// The first digit is bounded by the map's width; the last is free.
function slewDigitOk(d) {
  if (slewBuf.length !== 2) return true;
  const range = gridEntryRange(mapMeta);
  return Number(d) >= range.x[0] && Number(d) <= range.x[1];
}
function slewPadOpen() { return !slewPad.hidden; }
// A second open while the keypad is up is a no-op, so a repeated keybind press keeps the entry.
function openSlewPad() {
  if (slewPadOpen()) return;
  setSlewArmed(false);
  slewBuf = '';
  renderSlewPad();
  slewPad.hidden = false;
  slewPad.focus();
}
function closeSlewPad() { slewPad.hidden = true; }
function slewPadKey(k) {
  if (k === 'X') { closeSlewPad(); return; }
  if (k === 'BK') { slewBuf = slewBuf.slice(0, -1); renderSlewPad(); return; }
  if (k === 'ENT') {
    const w = gridToWorld(slewBuf, mapMeta);
    if (w) { closeSlewPad(); slewTo(w); } else renderSlewPad(slewBuf.length < 4 ? 'INCOMPLETE' : 'OFF MAP');
    return;
  }
  const range = gridEntryRange(mapMeta), step = slewBuf.length;
  const letter = k.charCodeAt(0) - 65;
  const ok = step === 0 ? letter >= range.z[0] && letter <= range.z[1]
           : step === 1 ? letter >= 0 && letter <= 9
           : step < 4 && /^\d$/.test(k) && slewDigitOk(k);
  if (ok) { slewBuf += k; renderSlewPad(); }
}
document.getElementById('slew-cancel').addEventListener('click', function() { slewPadKey('X'); });
document.getElementById('slew-enter').addEventListener('click', function() { slewPadKey('ENT'); });
slewPad.addEventListener('keydown', function(e) {
  e.stopPropagation();   // typing a grid must not fire the page's keybinds
  if (e.key === 'Escape') slewPadKey('X');
  else if (e.key === 'Enter') slewPadKey('ENT');
  else if (e.key === 'Backspace') slewPadKey('BK');
  else if (e.key.length === 1) slewPadKey(e.key.toUpperCase());
});
// Cursor Select while the keypad is open presses the tile under the PAD cursor. Returns true when
// it consumed the press.
function padPress(x, y) {
  if (!slewPadOpen()) return false;
  const r = overlay.getBoundingClientRect();
  const el = document.elementFromPoint(r.left + x, r.top + y);
  if (el && slewPad.contains(el) && el.tagName === 'BUTTON') el.click();
  return true;
}

// Right-click deselects (mouse only). auxclick, not contextmenu: a touch long-press also raises
// contextmenu, and on MAP that gesture places a waypoint.
overlay.addEventListener('auxclick', function(e) {
  if (e.button !== 2) return;
  const rect = overlay.getBoundingClientRect();
  deselectAt(e.clientX - rect.left, e.clientY - rect.top, 0);
});

overlay.addEventListener('click', function(e) {
  if (longPress && longPress.fired) { longPress = null; return; }   // that was a waypoint placement, not a select
  if (gestureMoved) return;   // that was a pan/pinch, not a select
  const rect = overlay.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  if (slewAt(mx, my)) return;
  // Touch taps reach past the icon (fat finger); a mouse stays precise.
  const pad = lastPointerType === 'touch' ? TOUCH_HIT_PAD : 0;
  selectAt(mx, my, pad);
});

// ── Remote control ────────────────────────────────────────────────────────────────
// Lets an embedder (the MFD frame) drive the map without reaching into it directly, so
// the map stays a self-contained component. Works same-origin and cross-origin (file://).
// Bezel Z+/Z- and zoom keybinds (issue #64): zoom about the PAD cursor when it's on screen, the
// same way the mouse wheel zooms about the pointer — falling back to the canvas centre (i.e. the
// CURRENT view's own centre point, not the map's absolute centre, since the anchor formula in
// zoomAbout scales the existing pan proportionally rather than resetting it) when there's no
// cursor to anchor on.
function zoomStep(factor) {
  if (!mapMeta) return;
  const z1 = clampZoom(view.zoom * factor);
  const p = activePos();
  const ox = viewSize.w / 2, oy = viewSize.h / 2;
  zoomAbout(z1, p ? p.x : ox, p ? p.y : oy);
}
window.addEventListener('message', function(e) {
  const m = e.data;
  if (!m || m.mfd !== true) return;
  if (m.action === 'map-active' && e.source === window.parent) {
    setViewActive(!!m.on);
    return;
  }
  if (disposed) return;
  // RELAY_MODE's whole input: the shell forwards the owning document's raw frames here instead of
  // this pane ever connecting itself. Same shapes TelemetrySource's own onFrame/onNoMission
  // callbacks already drive locally in owner mode — renderFrame/handleNoMission don't know or care
  // which path fed them.
  if (m.type === 'map-frame') {
    if (m.ping) handleNoMission(!!m.didEnd);
    else renderFrame(m.data);
    return;
  }
  switch (m.action) {
    case 'toggle-follow': if (mapMeta) setFollow(!followPlayer); break;
    case 'toggle-grid':   setGrid(!gridOn); break;
    case 'slew-toggle':   setSlewArmed(!slewArmed); break;
    case 'slew-keypad':   if (mapMeta) openSlewPad(); break;
    case 'slew-cursor':   slewToCursor(); break;
    case 'zoom-in':       zoomStep(1.5);   break;
    case 'zoom-out':      zoomStep(1 / 1.5); break;
    case 'status-request': source.rebroadcastStatus(); break;   // shell asked for the current status
    case 'sysdmg-request': source.rebroadcastSysdmg(); break;   // shell's boot catch-up (docs/battle-damage.md)
    // R+/R- (issue #38) — switch the active waypoint route; re-pull it and repaint so the map's
    // rendered line/markers switch immediately, same as a local long-press placement does.
    case 'route-next': WaypointsStore.cycleActiveRoute(1).then(function () { refreshWaypointRoute(); drawOverlay(); });  break;
    case 'route-prev': WaypointsStore.cycleActiveRoute(-1).then(function () { refreshWaypointRoute(); drawOverlay(); }); break;
    // W+/W- step route progress; with no active route the same actions arrive under S+/S- labels
    // and cycle the selected steer point. The plugin owns that context switch.
    case 'waypoint-next': WaypointsStore.stepNavigation(1).then(function () { refreshWaypointRoute(); drawOverlay(); });  break;
    case 'waypoint-prev': WaypointsStore.stepNavigation(-1).then(function () { refreshWaypointRoute(); drawOverlay(); }); break;
    // Holding W- (bezel or keybind) rewinds the active route to its first waypoint — a route-only
    // reset, unlike tap's steer-point fallback above: resetWaypoint(0) no-ops with no active route,
    // exactly the behavior we want, so no separate no-route branch is needed here.
    case 'waypoint-reset': WaypointsStore.resetWaypoint(0).then(function () { refreshWaypointRoute(); drawOverlay(); }); break;
    // PAD cursor (docs/page-cursor.md, docs/map-cursor.md) — the shell only ever sends these while
    // THIS map is the SOI's focused surface, so no further gating is needed here.
    case 'cursor-focus':  cursor.setFocus(!!m.on, viewSize.w / 2, viewSize.h / 2); break;
    case 'cursor':        if (m.x || m.y) setPadMode(true); cursor.setVector(m.x, m.y); break;
    // MAP registers onHold (waypoint placement), so it needs the LIVE held state, not the plain
    // edge-driven 'cursor-select' every other page uses — that fires onSelect() straight away and
    // would make Cursor Select's hold arbitration (pad-cursor.js's setSelectHeld) unreachable, same
    // as a mouse click short-circuiting tgt.js's own long-press timer.
    case 'cursor-held':   cursor.setSelectHeld(!!m.held); break;
    // Cursor Deselect (a dedicated keybind): hit-tests at the cursor, same reach as Cursor Select.
    case 'cursor-deselect': { const p = activePos(); if (p) deselectAt(p.x, p.y, CURSOR_HIT_PAD); } break;
  }
});

// ── Init ──────────────────────────────────────────────────────────────────────────
// ResizeObserver handles a zero-sized panel becoming visible without a polling animation.
function syncSizeWhenReady() { resizeOverlay(); }
loadPersistedView();       // adopt the persisted FLW + ZOOM + GRID (or the defaults) before the first paint
refreshWaypointRoute();    // load the active route (issue #38) before the first paint
syncSizeWhenReady();
setFollow(followPlayer);    // report the restored follow up to the shell (paints the FOLLOW chip)
setGrid(gridOn);            // report the restored grid state up to the shell (paints the GRID label)
if (!RELAY_MODE) source.connect();   // open /stream now that the renderer + interaction handlers are wired
// Classic full view retains its telemetry connection while rendering is suspended.
// Replaced documents release both transport and rendering resources.
function setViewActive(on) {
  if (disposed || viewActive === on) return;
  viewActive = on;
  if (!on) {
    animationFrames.forEach(cancelAnimationFrame);
    animationFrames.clear();
    drawPending = false;
    clickFlash = null; wptFlash = null;
    clearLongPress(); pointers.clear(); cursor.reset();
    if (mapRetryTimer) { clearTimeout(mapRetryTimer); mapRetryTimer = null; }
    ensureThreatAnimation();
  } else {
    resizeOverlay();
    if (lastData) renderFrame(lastData);
    if (mapMeta && mapImg.classList.contains('missing')) mapImg.onerror();
  }
}

function disposeMap() {
  if (disposed) return;
  setViewActive(false);
  disposed = true;
  source.disconnect();
  if (resizeObserver) resizeObserver.disconnect();
  window.removeEventListener('resize', resizeOverlay);
  mapImg.onload = mapImg.onerror = null;
  mapImg.removeAttribute('src');
  overlay.width = overlay.height = 0;
  viewSize.w = viewSize.h = 0;
  appliedDpr = 0;
  for (const key of Object.keys(iconImages)) {
    const img = iconImages[key].img;
    if (img) { img.onload = img.onerror = null; img.removeAttribute('src'); }
    delete iconImages[key];
  }
  for (const key of Object.keys(iconTints)) {
    iconTints[key].cv.width = iconTints[key].cv.height = 0;
    delete iconTints[key];
  }
  lastData = mapMeta = waypointRoute = null;
  steerPoints = []; hitTargets = []; navHitTargets = [];
  pendingSel.clear();
}
window.addEventListener('pagehide', disposeMap);
// A restored document needs fresh image callbacks and transport after full disposal.
window.addEventListener('pageshow', (e) => { if (e.persisted) window.location.reload(); });

// Keep the canvas sized to its panel. A ResizeObserver — not just window 'resize' — is essential:
// in split mode the shell sets this map iframe to display:none, so #map-panel collapses to 0×0
// (and any stray resize while hidden zeroes the canvas). When the pane is shown again the panel
// grows 0→N but no window 'resize' fires inside the iframe, so the canvas would stay 0×0 and the
// map renders black until a manual reload. Observing the panel catches that 0→N transition and
// re-sizes + redraws. (resizeOverlay is idempotent; the observer subsumes the window listener.)
if (window.ResizeObserver) {
  resizeObserver = new ResizeObserver(resizeOverlay);
  resizeObserver.observe(document.getElementById('map-panel'));
} else {
  window.addEventListener('resize', resizeOverlay);
}
