// TGP page — targeting-pod MJPEG feed. A pure reactive renderer driven by the shell over
// postMessage; single source of truth for BOTH layouts (full-screen iframe + split pane).
// See tgp.html for the message contract.

const tgpPanel   = document.getElementById('tgp-panel');
const tgpImg     = document.getElementById('tgp-img');
const tgpOverlay = document.getElementById('tgp-overlay');

// Start the MJPEG connection immediately; the server only emits frames while a target is
// locked, so the img stays hidden (NO LOCK shown) until the shell forwards active:true.
// MJPEG fires 'load' only once, so it can't detect a stall — but 'error' still covers the
// hard case where the connection breaks outright (network blip, backgrounded tab, server-side
// disconnect). <img> never retries a stream on its own, so without this the feed stays dead
// until the whole page is reloaded — reopen the connection ourselves instead.
// Every teardown/resume/retry decision on this page is logged, so a stopped feed shows which one
// fired (or didn't). Tagged consistently so it's easy to filter in devtools; console.info rather
// than .log/.debug so it survives a "Info" level filter.
function tgpLog(msg) { console.info('[NOXMFD TGP] ' + msg); }

let tgpRetryCount = 0;
let tgpRetryTimer = null;
let tgpTornDown = window.location.hash === '#cfg';
function scheduleTgpRetry() {
  if (tgpTornDown || tgpRetryTimer) return;
  tgpLog('img error fired — scheduling retry in 1200ms (attempt ' + (tgpRetryCount + 1) + ').');
  tgpRetryTimer = setTimeout(function () {
    tgpRetryTimer = null;
    if (tgpTornDown) return;
    tgpLog('retrying now (attempt ' + (tgpRetryCount + 1) + ').');
    tgpImg.src = '/tgp.mjpg?r=' + (++tgpRetryCount);
  }, 1200);
}
if (!tgpTornDown) tgpImg.src = '/tgp.mjpg';
tgpImg.addEventListener('error', function() {
  if (tgpTornDown) return;
  tgpPanel.classList.remove('has-feed');
  scheduleTgpRetry();
});

// Explicitly stop page-owned work before iframe navigation; src='' can issue another request.
function suspendTgp(reason) {
  if (tgpTornDown) return;
  tgpLog('suspending (' + reason + ').');
  tgpTornDown = true;
  if (tgpRetryTimer) { clearTimeout(tgpRetryTimer); tgpRetryTimer = null; }
  overlayObserver.disconnect();
  stopSteer();
  tgpImg.removeAttribute('src');
  ovBoxes.replaceChildren();
}
window.addEventListener('pagehide', function () { suspendTgp('pagehide'); });
function resumeTgp(reason) {
  if (!tgpTornDown) return;
  tgpLog('resuming (' + reason + ').');
  tgpTornDown = false;
  overlayObserver.observe(tgpPanel);
  tgpImg.src = '/tgp.mjpg';
}
window.addEventListener('hashchange', function () {
  tgpLog('hashchange fired, hash=' + JSON.stringify(window.location.hash) + '.');
  if (window.location.hash === '#cfg') suspendTgp('hashchange to #cfg');
  else resumeTgp('hashchange away from #cfg');
});
window.addEventListener('pageshow', function (e) {
  tgpLog('pageshow fired, persisted=' + e.persisted + ', hash=' + JSON.stringify(window.location.hash) + '.');
  // A restored document needs its stream and observer, but must not resume held input.
  if (e.persisted && window.location.hash !== '#cfg') resumeTgp('pageshow persisted');
});

// The picture's own size inside the panel, without the letterbox bars; 0x0 until the first frame.
function pictureSize() {
  const nw = tgpImg.naturalWidth, nh = tgpImg.naturalHeight;
  const pw = tgpPanel.clientWidth, ph = tgpPanel.clientHeight;
  if (!nw || !nh || !pw || !ph) return { w: 0, h: 0 };
  const imgAspect = nw / nh;
  return imgAspect > pw / ph ? { w: pw, h: pw / imgAspect } : { w: ph * imgAspect, h: ph };
}

// Keeps the overlay's box pinned to the <img>'s real letterboxed content rect, not the panel's
// own box — object-fit:contain centers the picture inside whatever box the panel ends up with,
// and that box's aspect only matches the frame's 3:2 when the container's own shape allows it
// (see tgp.css's .tgp-overlay comment). 'load' only fires once per MJPEG connection, but that's
// enough to learn naturalWidth/naturalHeight since the capture size doesn't change frame to frame;
// ResizeObserver re-derives the rect whenever the panel itself changes shape (split-pane resize,
// orientation change, browser resize).
function syncOverlayRect() {
  if (tgpTornDown) return;
  const { w, h } = pictureSize();
  if (!w) return;
  const pw = tgpPanel.clientWidth, ph = tgpPanel.clientHeight;
  tgpOverlay.style.left   = ((pw - w) / 2) + 'px';
  tgpOverlay.style.top    = ((ph - h) / 2) + 'px';
  tgpOverlay.style.width  = w + 'px';
  tgpOverlay.style.height = h + 'px';
}
tgpImg.addEventListener('load', syncOverlayRect);
const overlayObserver = new ResizeObserver(syncOverlayRect);
if (!tgpTornDown) overlayObserver.observe(tgpPanel);

// HQ-mode stat overlay (docs/tgp-high-quality-mode.md) — drawn from the shell's 'tgp' message.
// Native mode already has this baked into the video for free, because Native captures the game's
// own stacked-camera UICam output directly — true for a locked target AND for manual mode
// (TgpNativeOverlay populates the exact same TargetScreenUI fields either way, docs/tgp-manual-
// control.md's "In-cockpit overlay"). So this only ever draws client-side in HQ quality, for
// EITHER case — drawing it in Native too double-shows everything (baked into the pixels AND drawn
// again as HTML on top). Layout matches the in-cockpit TargetScreenUI screen (stacked corner
// groups + a bearing compass + a lock box per target), not the raw field order.
const ovType    = document.getElementById('tgp-ov-type');
const ovPilot   = document.getElementById('tgp-ov-pilot');
const ovRng     = document.getElementById('tgp-ov-rng');
const ovAlt     = document.getElementById('tgp-ov-alt');
const ovSpd     = document.getElementById('tgp-ov-spd');
const ovHdg     = document.getElementById('tgp-ov-hdg');
const ovRelAlt  = document.getElementById('tgp-ov-relalt');
const ovRelSpd  = document.getElementById('tgp-ov-relspd');
const ovNeedle  = document.getElementById('tgp-ov-needle');
const ovBrg     = document.getElementById('tgp-ov-bearing');
const ovGrid    = document.getElementById('tgp-ov-grid');
const ovMode    = document.getElementById('tgp-ov-mode');
const ovMag     = document.getElementById('tgp-ov-mag');
const ovBoxes   = document.getElementById('tgp-ov-boxes');

const TGP_STATUS_TAG = { jammed: 'JAM', lased: 'LASE', outdated: 'OLD' };

// Battle damage (docs/battle-damage.md): the TGP FAIL screen with the camera; with only the laser
// designator lost, the feed runs on and its laser readouts read LASER FAIL — the standalone tag
// (the only one Native's baked-in overlay can get) and the [LASE] tag below. A status that lands
// before the module resolves is applied once it does. Node's self-check hands the module in itself.
const laserTag = document.getElementById('tgp-laser-fail');
let failScreen = null, laserFailedOf = null, dmgStatus = null, laserDown = false;
function applyDamage() {
  if (!failScreen || !dmgStatus) return;
  failScreen(dmgStatus);
  laserDown = laserFailedOf(dmgStatus);
  laserTag.hidden = !laserDown;
}
function initBattleDamage(bd) {
  failScreen = bd.createFailScreen(document, 'tgp');
  laserFailedOf = bd.laserFailed;
  applyDamage();
}
if (typeof module !== 'undefined' && module.exports) module.exports = { initBattleDamage: initBattleDamage };
else import('/assets/services/battle-damage.js').then(initBattleDamage);

// Null-safe rounding for fields with no unit conversion of their own (bearing/heading/elevation
// degrees) — range/altitude/speed arrive already formatted in the player's Metric/Imperial
// preference (UnitConverter.*Reading, server-side), so this isn't used for those.
function fmtDash(value, suffix) { return value == null ? '-' : Math.round(value) + suffix; }

function applyOverlay(resolution, data) {
  const manual = !!data && !!data.manual;
  const locked = !!data && data.cnt > 0;
  const show = resolution !== 'native' && (manual || locked);
  tgpPanel.classList.toggle('show-overlay', show);
  tgpPanel.classList.toggle('tgp-point-track', manual && !!data.pointTrack);
  if (!show) { renderBoxes([]); return; }

  // Resync every update rather than trusting 'load'/ResizeObserver alone — on first lock,
  // ResizeObserver's initial callback can fire before the MJPEG <img> has a naturalWidth yet, and
  // syncOverlayRect() silently no-ops until something un-stale triggers it again (a manual resize
  // is what synced it before). This makes it correct on the very first frame, at negligible cost.
  syncOverlayRect();

  if (manual) { applyManualOverlay(data); return; }

  ovType.textContent = data.type;
  ovType.className   = 'tgp-ov-title' + (data.status === 'friendly' ? ' friendly' : ' hostile');
  const tag = data.status === 'lased' && laserDown ? 'LASER FAIL' : TGP_STATUS_TAG[data.status];
  if (tag) {
    const span = document.createElement('span');
    span.className = 'tgp-ov-tag';
    span.textContent = '[' + tag + ']';
    ovType.appendChild(span);
  }
  ovPilot.textContent = data.pilot || '';
  ovSpd.classList.remove('tgp-ov-hidden');

  ovRng.textContent = 'RNG ' + data.range;

  if (data.hasDetail) {
    ovAlt.textContent    = 'ALT ' + data.alt;
    ovSpd.textContent    = 'SPD ' + data.spd;
    ovHdg.textContent    = 'HDG ' + fmtDash(data.hdg, '°');
    ovRelAlt.textContent = 'REL ' + data.relAlt;
    ovRelSpd.textContent = 'REL ' + data.relSpd;
  } else {
    ovAlt.textContent = 'ALT -'; ovSpd.textContent = 'SPD -'; ovHdg.textContent = 'HDG -';
    ovRelAlt.textContent = 'REL -'; ovRelSpd.textContent = 'REL -';
  }

  // +180: camMount's local yaw isn't nose-relative the way wpt.js's relativeBearing is — it's 180°
  // off that, so a plain rotate(brg) (matching wpt.js's compass convention) lands exactly opposite
  // the real needle across four confirmed clock positions (9/10/11/12 real -> 3/4/5/6 shown, a
  // clean point reflection, not a mirror). Confirmed via precise in-game clock-position reads, not
  // screenshot pixel-reading — the latter isn't reliable enough for a calibration this exact.
  ovNeedle.style.transform = 'rotate(' + (data.brg + 180) + 'deg)';
  ovBrg.textContent = Math.round(data.brg) + '°';
  ovGrid.textContent = 'GRID: ' + data.grid;
  ovMode.textContent = 'MODE: ' + (data.ir ? 'IR' : 'COLOR');
  ovMag.textContent  = 'Mag x' + data.mag.toFixed(1);

  renderBoxes(data.boxes);
}

// Manual mode's own field mapping — same server-computed values TgpNativeOverlay draws onto the
// in-cockpit screen (TgpManualControl.ComputeOverlaySample), just rendered into this page's
// existing corner-group elements instead of duplicating that layout. No pilot (never a real
// target), no per-target lock boxes, and no own-aircraft SPD (duplicates the flight HUD — same
// call TgpNativeOverlay made). HDG's slot carries elevation instead, matching the in-cockpit
// overlay's own repurposing (a locked target only ever needed bearing; manual pointing has both).
// RNG/ALT/REL/CLO all arrive pre-formatted server-side (UnitConverter.DistanceReading/
// AltitudeReading/SpeedReading), same as applyOverlay's locked-target case above — this page never
// converts a raw meters/mps number itself, so nothing here can drift from the in-cockpit overlay's
// own units.
function applyManualOverlay(data) {
  ovType.textContent = data.pointTrack ? 'POINT TRACK' : 'MANUAL';
  ovType.className   = 'tgp-ov-title';
  ovPilot.textContent = '';
  ovSpd.classList.add('tgp-ov-hidden');

  ovRng.textContent    = data.hasDetail ? 'RNG ' + data.range   : 'RNG -';
  ovAlt.textContent    = data.hasDetail ? 'ALT ' + data.alt     : 'ALT -';
  ovRelAlt.textContent = data.hasDetail ? 'REL ' + data.relAlt  : 'REL -';
  ovRelSpd.textContent = 'CLO ' + (data.clo || '-');
  ovHdg.textContent    = 'EL ' + Math.round(data.el) + '°';

  ovNeedle.style.transform = 'rotate(' + (data.brg + 180) + 'deg)';
  ovBrg.textContent = Math.round(data.brg) + '°';
  ovGrid.textContent = data.hasDetail ? 'GRID: ' + data.grid : 'GRID: -';
  ovMode.textContent = 'MODE: ' + (data.ir ? 'IR' : 'COLOR');
  ovMag.textContent  = 'Mag x' + data.mag.toFixed(1);

  renderBoxes([]);
}

// One <div> per locked target, positioned from the server's WorldToViewportPoint output
// (0-1, y-up — flipped here since CSS top is top-down). Rebuilt each update; box counts are
// small (typically 1-3 targets) so this is simpler than diffing/pooling elements.
function renderBoxes(boxes) {
  ovBoxes.replaceChildren();
  if (!Array.isArray(boxes)) return;
  for (const b of boxes) {
    if (!b.vis || b.x < 0 || b.x > 1 || b.y < 0 || b.y > 1) continue;
    const div = document.createElement('div');
    div.className = 'tgp-ov-box ' + (b.status || 'target');
    div.style.left = (b.x * 100) + '%';
    div.style.top  = ((1 - b.y) * 100) + '%';
    ovBoxes.appendChild(div);
  }
}

window.addEventListener('message', function(e) {
  if (tgpTornDown) return;
  const m = e.data;
  if (!m || m.mfd !== true) return;
  if (m.type === 'tgp') {
    tgpPanel.classList.toggle('has-feed', !!m.active);
    tgpPanel.classList.toggle('tgp-manual', !!m.manual);
    if (!m.manual) stopSteer();   // a real lock took the camera over
    const resolution = m.resolution || (m.quality === 'hq' ? 'mid' : 'native');
    applyOverlay(resolution, m.data || null);
  } else if (m.type === 'sysdmg-push') {
    dmgStatus = m.data || null;
    applyDamage();
  } else if (m.type === 'orient') {
    // App-wide orientation forwarded by the shell — drives body.portrait/.landscape so any
    // orientation rules track the device, not the (wide+short) pane box.
    document.body.classList.toggle('portrait',  m.orientation === 'portrait');
    document.body.classList.toggle('landscape', m.orientation !== 'portrait');
  }
});

// ── Press and drag to steer the manual camera (docs/tgp-manual-control.md's "Drag to steer") ─────
// A joystick with nothing drawn: its centre is wherever the press lands, and the camera turns toward
// the drag for as long as it is held, faster the further out. Mouse and touch alike.
const STEER_KEEPALIVE_MS = 50;    // the plugin drops a held pan it hasn't heard about for 250ms
const STEER_FULL_RADIUS = 0.25;   // full speed at this distance from the press, in picture heights
const STEER_DEADZONE = 0.08;      // fraction of that radius, so a press or a shaky finger holds still
// The slowest pan just past the dead zone. A curve starting from zero turns too slowly to see at first,
// which feels like a much larger dead zone.
const STEER_MIN_OUTPUT = 0.15;
let steerPointerId = null;
let steerStartX = 0, steerStartY = 0;
let steerX = 0, steerY = 0;       // held deflection, [-1,1], right/down positive
let steerTimer = null;

function sendSteer() { sendCommand('tgp.pan.set', { x: steerX, y: steerY }).catch(function () {}); }

function setSteer(x, y) {
  const wasHeld = steerX !== 0 || steerY !== 0;
  steerX = x; steerY = y;
  if (wasHeld && !x && !y) sendSteer();   // stop now rather than when the plugin times it out
}

tgpPanel.addEventListener('pointerdown', function (e) {
  if (tgpTornDown || e.button !== 0 || steerPointerId !== null) return;   // one press at a time
  if (!tgpPanel.classList.contains('tgp-manual')) return;
  // First, because it throws if the touch has already ended; a press marked as started here would then
  // never see its pointerup and would block every later one.
  tgpPanel.setPointerCapture(e.pointerId);
  steerPointerId = e.pointerId;
  steerStartX = e.clientX; steerStartY = e.clientY;
  steerTimer = setInterval(function () { if (steerX || steerY) sendSteer(); }, STEER_KEEPALIVE_MS);
});
tgpPanel.addEventListener('pointermove', function (e) {
  if (e.pointerId !== steerPointerId) return;
  const radius = pictureSize().h * STEER_FULL_RADIUS;
  const dx = e.clientX - steerStartX, dy = e.clientY - steerStartY;
  const dist = Math.hypot(dx, dy);
  if (!radius || dist <= radius * STEER_DEADZONE) { setSteer(0, 0); return; }
  const past = (Math.min(dist / radius, 1) - STEER_DEADZONE) / (1 - STEER_DEADZONE);
  const speed = STEER_MIN_OUTPUT + (1 - STEER_MIN_OUTPUT) * past;
  setSteer(dx / dist * speed, dy / dist * speed);
});
function stopSteer() {
  if (steerPointerId === null) return;
  const pointerId = steerPointerId;
  steerPointerId = null;
  clearInterval(steerTimer);
  steerTimer = null;
  if (tgpPanel.hasPointerCapture(pointerId)) tgpPanel.releasePointerCapture(pointerId);
  setSteer(0, 0);
}
function endSteer(e) { if (e.pointerId === steerPointerId) stopSteer(); }
tgpPanel.addEventListener('pointerup', endSteer);
tgpPanel.addEventListener('pointercancel', endSteer);
tgpPanel.addEventListener('lostpointercapture', endSteer);
window.addEventListener('blur', stopSteer);
window.addEventListener('contextmenu', function (e) { e.preventDefault(); });   // long-press must not pop a menu
