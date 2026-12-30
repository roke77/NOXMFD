// Node self-check for the TGP page's postMessage contract. Run:
//   node src/web/pages/tgp/tgp.test.js

const assert = require('assert');

class ClassList {
  constructor() { this.values = new Set(); }
  add(name) { this.values.add(name); }
  remove(name) { this.values.delete(name); }
  toggle(name, on) { on ? this.add(name) : this.remove(name); }
  contains(name) { return this.values.has(name); }
}

class Element {
  constructor(id) {
    this.id = id;
    this.classList = new ClassList();
    this.style = {};
    this.children = [];
    this.textContent = '';
    this.className = '';
    this.clientWidth = 300;
    this.clientHeight = 200;
    this.naturalWidth = 300;
    this.naturalHeight = 200;
    this.listeners = {};
  }
  addEventListener(type, cb) { this.listeners[type] = cb; }
  appendChild(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  setPointerCapture() {}
  hasPointerCapture() { return false; }
  removeAttribute(name) { delete this[name]; }
}

const ids = [
  'tgp-panel', 'tgp-img', 'tgp-overlay', 'tgp-ov-type', 'tgp-ov-pilot', 'tgp-ov-rng',
  'tgp-ov-alt', 'tgp-ov-spd', 'tgp-ov-hdg', 'tgp-ov-relalt', 'tgp-ov-relspd',
  'tgp-ov-needle', 'tgp-ov-bearing', 'tgp-ov-grid', 'tgp-ov-mode', 'tgp-ov-mag',
  'tgp-ov-boxes', 'tgp-laser-fail',
];
const elements = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
const listeners = {};

global.document = {
  body: new Element('body'),
  getElementById(id) { return elements[id]; },
  createElement() { return new Element('created'); },
};
global.window = {
  location: { hash: '' },
  addEventListener(type, cb) { listeners[type] = cb; },
};
let observing = false;
global.ResizeObserver = class {
  constructor(cb) { this.cb = cb; }
  observe() { observing = true; this.cb(); }
  disconnect() { observing = false; }
};

// Fakes for the steering's outbound command + keepalive timer, so its tests below run without a real
// network call or a real wait.
const commandLog = [];
global.sendCommand = function (cmd, args) { commandLog.push({ cmd, args }); return { catch() {} }; };
let timerFn = null;
global.setInterval = function (fn) { timerFn = fn; return 1; };
global.clearInterval = function () { timerFn = null; };

const tgp = require('./tgp.js');

assert.ok(listeners.message, 'tgp.js should register a message listener');

listeners.message({ data: { mfd: true, type: 'tgp', active: true, manual: true, quality: 'native' } });
assert.ok(elements['tgp-panel'].classList.contains('has-feed'), 'active feed should set has-feed');
assert.ok(elements['tgp-panel'].classList.contains('tgp-manual'), 'manual feed should set tgp-manual');
assert.ok(!elements['tgp-panel'].classList.contains('show-overlay'), 'no data payload should not show the overlay');

// Manual mode in NATIVE quality must NOT draw the client-side overlay: Native's captured video
// already bakes this in (TgpNativeOverlay populates the same TargetScreenUI fields the video
// capture reads, including its own crosshair) — drawing it again here double-shows everything.
const nativeManualData = {
  cnt: 0, manual: true, pointTrack: false, hasDetail: true,
  mag: 4.5, range: '2.4km', alt: '68m', relAlt: '-934m', clo: '-267km/h', el: -8, brg: 135, grid: 'Kf53', ir: false,
};
listeners.message({ data: { mfd: true, type: 'tgp', active: true, quality: 'native', manual: true, data: nativeManualData } });
assert.ok(!elements['tgp-panel'].classList.contains('show-overlay'), 'manual data must NOT show the client overlay in native quality (already baked into the video)');
assert.ok(!elements['tgp-panel'].classList.contains('tgp-point-track'), 'no client overlay in native quality means no client Point Track dot either');

// Manual-mode overlay data (docs/tgp-manual-control.md's "In-cockpit overlay" / web parity) draws
// at MID or HIGH resolution, same corner-group elements as the locked-target case but a different
// field mapping (applyManualOverlay). Own-aircraft SPD is hidden, not dashed, matching the
// in-cockpit overlay's own SetActive(false).
listeners.message({ data: { mfd: true, type: 'tgp', active: true, resolution: 'high', quality: 'native', manual: true, data: {
  cnt: 0, manual: true, pointTrack: false, hasDetail: true,
  mag: 4.5, range: '2.4km', alt: '68m', relAlt: '-934m', clo: '-267km/h', el: -8, brg: 135, grid: 'Kf53', ir: false,
} } });
assert.ok(elements['tgp-panel'].classList.contains('show-overlay'), 'manual data should show the overlay at HIGH resolution');
assert.ok(!elements['tgp-panel'].classList.contains('tgp-point-track'), 'pointTrack:false should not set tgp-point-track');
assert.strictEqual(elements['tgp-ov-type'].textContent, 'MANUAL', 'manual type label');
assert.strictEqual(elements['tgp-ov-pilot'].textContent, '', 'manual mode has no pilot');
assert.ok(elements['tgp-ov-spd'].classList.contains('tgp-ov-hidden'), 'manual mode hides own-aircraft SPD');
assert.strictEqual(elements['tgp-ov-rng'].textContent, 'RNG 2.4km', 'manual range formatting');
assert.strictEqual(elements['tgp-ov-hdg'].textContent, 'EL -8°', 'manual mode shows elevation in the HDG slot');
// range/alt/relAlt/clo all arrive pre-formatted (server-side UnitConverter.DistanceReading/
// AltitudeReading/SpeedReading) — the client renders them verbatim rather than re-deriving units
// from raw meters/mps, so they can't drift from the in-cockpit overlay's own units (km/nm or m/ft,
// km/h or kt — whichever the player has set).
assert.strictEqual(elements['tgp-ov-relspd'].textContent, 'CLO -267km/h', 'manual mode shows closure rate, not target closing speed');
assert.strictEqual(elements['tgp-ov-grid'].textContent, 'GRID: Kf53', 'manual grid');
assert.strictEqual(elements['tgp-ov-mag'].textContent, 'Mag x4.5', 'manual magnification');

// MID resolution must show the overlay too, not just HIGH — a regression that narrowed the gate to
// resolution === 'high' would otherwise pass every other test in this file (the Point Track/dash
// tests below only ever check field formatting, not show-overlay itself).
listeners.message({ data: { mfd: true, type: 'tgp', active: true, resolution: 'mid', manual: true, data: {
  cnt: 0, manual: true, pointTrack: false, hasDetail: false,
  mag: 1.0, range: '-', alt: '-', relAlt: '-', clo: '-', el: 0, brg: 0, grid: '', ir: false,
} } });
assert.ok(elements['tgp-panel'].classList.contains('show-overlay'), 'manual data should show the overlay at MID resolution too');

// Point Track locked — label and box both flip.
listeners.message({ data: { mfd: true, type: 'tgp', active: true, quality: 'hq', manual: true, data: {
  cnt: 0, manual: true, pointTrack: true, hasDetail: true,
  mag: 4.5, range: 2400, alt: 68, relAlt: -934, clo: '-267km/h', el: -8, brg: 135, grid: 'Kf53', ir: false,
} } });
assert.strictEqual(elements['tgp-ov-type'].textContent, 'POINT TRACK', 'point track type label');
assert.ok(elements['tgp-panel'].classList.contains('tgp-point-track'), 'pointTrack:true should set tgp-point-track');

// No raycast hit — dashes, not stale numbers from the previous update.
listeners.message({ data: { mfd: true, type: 'tgp', active: true, quality: 'hq', manual: true, data: {
  cnt: 0, manual: true, pointTrack: false, hasDetail: false,
  mag: 0.5, range: '-', alt: '-', relAlt: '-', clo: '-', el: 12, brg: -30, grid: '', ir: false,
} } });
assert.strictEqual(elements['tgp-ov-rng'].textContent, 'RNG -', 'no-hit range shows a dash');
assert.strictEqual(elements['tgp-ov-grid'].textContent, 'GRID: -', 'no-hit grid shows a dash');
assert.strictEqual(elements['tgp-ov-relspd'].textContent, 'CLO -', 'no-hit closure shows a dash');

listeners.message({ data: { mfd: true, type: 'tgp', active: false, manual: false, quality: 'hq', data: null } });
assert.ok(!elements['tgp-panel'].classList.contains('has-feed'), 'inactive feed should clear has-feed');
assert.ok(!elements['tgp-panel'].classList.contains('tgp-manual'), 'manual:false should clear tgp-manual');
assert.ok(!elements['tgp-panel'].classList.contains('tgp-point-track'), 'manual:false should clear tgp-point-track too');

listeners.message({ data: { mfd: true, type: 'orient', orientation: 'portrait' } });
assert.ok(document.body.classList.contains('portrait'), 'portrait orientation should be reflected on body');
assert.ok(!document.body.classList.contains('landscape'), 'portrait orientation should clear landscape');

// Drag to steer (docs/tgp-manual-control.md) — exercised through the registered pointer listeners,
// since this fake DOM has no real event dispatch. The fake panel and image are both 300x200, so the
// picture is 200px high and full deflection is 50px from the press.
const panel = elements['tgp-panel'];
const at = (pointerId, clientX, clientY, button = 0) => ({ pointerId, clientX, clientY, button });
const setManual = (on) => listeners.message({ data: { mfd: true, type: 'tgp', active: true, manual: on } });
const sent = () => commandLog.at(-1).args;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ': ' + a + ' vs ' + b);

panel.listeners.pointerdown(at(1, 100, 100));
assert.strictEqual(timerFn, null, 'outside manual mode a press does nothing');
setManual(true);
panel.listeners.pointerdown(at(1, 100, 100, 2));
assert.strictEqual(timerFn, null, 'only the left button steers');

// The press point is the stick's centre, wherever on the picture it lands.
panel.listeners.pointerdown(at(1, 20, 180));
panel.listeners.pointermove(at(1, 23, 180));
timerFn();
assert.strictEqual(commandLog.length, 0, 'a press, or a wobble inside the dead zone, sends nothing');

panel.listeners.pointermove(at(1, 220, -20));
timerFn(); timerFn(); timerFn();
assert.strictEqual(commandLog.length, 3, 'holding still keeps sending, so the camera keeps turning');
assert.strictEqual(commandLog[0].cmd, 'tgp.pan.set');
near(sent().x, Math.SQRT1_2, 'top right steers right');
near(sent().y, -Math.SQRT1_2, 'top right steers up, capped at full deflection on the diagonal');

panel.listeners.pointermove(at(1, 24.1, 180));
timerFn();
assert.ok(sent().x > 0.15 && sent().x < 0.16 && sent().y === 0, 'just past the dead zone turns slowly, not imperceptibly');

let count = commandLog.length;
panel.listeners.pointerdown(at(2, 0, 0));
panel.listeners.pointermove(at(2, 50, 50));
panel.listeners.pointerup(at(2, 50, 50));
assert.ok(timerFn && commandLog.length === count, 'a second finger neither steers nor ends the press');

let menuBlocked = false;
listeners.contextmenu({ preventDefault() { menuBlocked = true; } });
assert.ok(menuBlocked, 'a long press opens no menu');

panel.listeners.pointermove(at(1, 20, 180));
assert.deepStrictEqual(sent(), { x: 0, y: 0 }, 'back at the press point stops at once');
count = commandLog.length;
timerFn();
assert.strictEqual(commandLog.length, count, 'and goes quiet');

panel.listeners.pointermove(at(1, 70, 180));
timerFn();
near(sent().x, 1, 'full deflection at a quarter of the picture height');
panel.listeners.pointerup(at(1, 70, 180));
assert.deepStrictEqual(sent(), { x: 0, y: 0 }, 'release stops the camera');
assert.strictEqual(timerFn, null);

// A panel taller than the picture letterboxes it: the scale is the picture's height, not the panel's.
panel.clientHeight = 400;
panel.listeners.pointerdown(at(3, 0, 0));
panel.listeners.pointermove(at(3, 0, 50));
timerFn();
near(sent().y, 1, 'letterbox bars do not change the scale');
panel.clientHeight = 200;
panel.listeners.pointerup(at(3, 0, 50));

panel.setPointerCapture = () => { throw new Error('NotFoundError'); };
assert.throws(() => panel.listeners.pointerdown(at(7, 0, 0)));
delete panel.setPointerCapture;
panel.listeners.pointerdown(at(8, 0, 0));
assert.ok(timerFn, 'a press that ended before capture does not block the next one');
panel.listeners.pointermove(at(8, 50, 0));
timerFn();
setManual(false);
assert.strictEqual(timerFn, null, 'manual mode ending ends the press');
assert.deepStrictEqual(sent(), { x: 0, y: 0 });

setManual(true);
panel.listeners.pointerdown(at(4, 0, 0));
panel.listeners.pointermove(at(4, 50, 0));
timerFn();
elements['tgp-img'].listeners.error();
listeners.pagehide();
assert.strictEqual(observing, false);
assert.strictEqual(timerFn, null);
assert.strictEqual(elements['tgp-img'].src, undefined);
assert.deepStrictEqual(sent(), { x: 0, y: 0 }, 'teardown stops the camera');
listeners.pagehide();
panel.listeners.pointerdown(at(5, 0, 0));
assert.strictEqual(timerFn, null, 'teardown is idempotent and blocks new input');
listeners.pageshow({ persisted: true });
assert.strictEqual(observing, true);
assert.strictEqual(elements['tgp-img'].src, '/tgp.mjpg');
assert.strictEqual(timerFn, null, 'restoration never resumes a press');
panel.listeners.pointerdown(at(6, 0, 0));
listeners.blur();
assert.strictEqual(timerFn, null, 'focus loss ends the press');

// Battle damage (docs/battle-damage.md): laser designator lost alone → the feed keeps running, the
// standalone tag shows and [LASE] reads [LASER FAIL]; camera lost → the TGP FAIL screen instead.
(async () => {
  tgp.initBattleDamage(await import('../../services/battle-damage.js'));
  const failScreen = document.body.children.at(-1);
  const dmg = (o) => ({ data: { mfd: true, type: 'sysdmg-push', data: Object.assign({ on: true, radar: 'ok', tgp: 'ok', laser: 'ok' }, o) } });
  const lockedLased = { mfd: true, type: 'tgp', active: true, resolution: 'high', data: {
    cnt: 1, status: 'lased', type: 'T-90', range: '3km', hasDetail: false, brg: 0, grid: 'Kf53', ir: false, mag: 1, boxes: [] } };

  listeners.message(dmg({ laser: 'fail' }));
  listeners.message({ data: lockedLased });
  assert.strictEqual(elements['tgp-laser-fail'].hidden, false, 'laser lost shows LASER FAIL');
  assert.strictEqual(elements['tgp-ov-type'].children.at(-1).textContent, '[LASER FAIL]', '[LASE] reads [LASER FAIL]');
  assert.ok(elements['tgp-panel'].classList.contains('has-feed'), 'the feed keeps running');
  assert.strictEqual(failScreen.hidden, true, 'no TGP FAIL screen for a laser-only loss');

  listeners.message(dmg({ laser: 'fail', tgp: 'fail' }));
  assert.strictEqual(failScreen.hidden, false, 'camera lost puts up the TGP FAIL screen');
  assert.strictEqual(failScreen.textContent, 'TGP FAIL');
  assert.strictEqual(elements['tgp-laser-fail'].hidden, true, 'TGP FAIL subsumes LASER FAIL');

  listeners.message(dmg({ on: false, laser: 'fail', tgp: 'fail' }));
  assert.strictEqual(failScreen.hidden, true, 'option off: nothing fails');
  console.log('tgp.test.js: OK');
})().catch((e) => { console.error(e); process.exit(1); });
