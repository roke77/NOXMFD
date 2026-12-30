// Self-check for the telemetry frame handler. Run: `node telemetry-source.test.js`.
//
// The ONE property guarded here: a malformed frame must cost exactly one frame, never the session.
// The plugin hand-rolls its telemetry JSON (src/plugin/Telemetry/TelemetryJson.cs), so a serializer bug arrives as a
// parse throw in _onMessage — and an uncaught one takes down that tick's whole fan-out, freezing
// every page while the SSE connection stays open and the watchdog stays quiet. That failure has
// happened twice for real (a format string that dropped its decimal placeholder; unescaped control
// characters), which is why the recovery path is worth pinning down rather than trusting by eye.
//
// The drop is logged, not swallowed: both real bugs were persistent rather than transient blips,
// and the console error is what located them. So the log is also rate-limited — otherwise a
// persistent bug buries the console at 10 errors a second and hides the very message you need.
//
// Loaded with dynamic import() because this module is an ES module while the repo's other
// self-checks are CommonJS. Needs Node >= 22.7 (ESM syntax detection) since there is no
// package.json declaring the type.
const assert = require('assert');

(async () => {
  const { TelemetrySource, gridLabel, gridToWorld, gridEntryRange, gridEastingPrefix } = await import('./telemetry-source.js');

  // ── gridLabel ───────────────────────────────────────────────────────────────────────
  // Reproduces the game's own grid label from world coords, and is read in two places (the MAP
  // page's HUD readout and this module's target derivation), so a slip shows up twice. The label
  // is what a pilot calls out, which makes silently-wrong output worse than an obvious blank.
  {
    const meta = { w: 100000, h: 100000, ox: 50000, oy: 50000 };   // the 100km map the harness mocks

    // Origin sits at (-ox, +oy) in world space, so the map's top-left corner is Aa00.
    assert.strictEqual(gridLabel(-50000, 50000, meta), 'Aa00', 'top-left corner should be Aa00');
    // Both axes are major/minor pairs on the same 10km/1km scale: X as two digits, Z as an
    // uppercase/lowercase letter pair.
    assert.strictEqual(gridLabel(-40000, 50000, meta), 'Aa10', '+10km east should step the major X digit');
    assert.strictEqual(gridLabel(-49000, 50000, meta), 'Aa01', '+1km east should step the minor X digit');
    assert.strictEqual(gridLabel(-50000, 40000, meta), 'Ba00', '10km south should step the UPPERCASE letter');
    assert.strictEqual(gridLabel(-50000, 49000, meta), 'Ab00', '1km south should step the lowercase letter');
    assert.strictEqual(gridLabel(-50000, -50000, meta), 'Ka00', '100km south should be ten uppercase steps');

    // MAP's 1 km edge labels (map.js drawGrid) name square i across, j down by the label at its
    // centre — digits along the top, letters down the left. An offset that isn't a whole km must not
    // shift a square's name, as a point on its line could.
    const odd = { w: 100000, h: 100000, ox: 50000.7, oy: 49999.3 };
    const centre = (i, j) => gridLabel((i + 0.5) * 1000 - odd.ox, odd.oy - (j + 0.5) * 1000, odd);
    assert.strictEqual(centre(45, 92), 'Jc45', 'square 45 across, 92 down is Jc45');
    assert.strictEqual(centre(40, 90).slice(2), '40', 'first square of a major column reads 40');
    assert.strictEqual(centre(49, 99).slice(0, 2), 'Jj', 'last square of a major row reads Jj');

    // No map metadata yet (pre-mission, or a map that never loaded) — a dash, not a crash or 'NaN'.
    assert.strictEqual(gridLabel(0, 0, null), '—', 'missing meta should read as a dash');
    assert.strictEqual(gridLabel(0, 0, undefined), '—', 'undefined meta should read as a dash');

    // Off the map's west/south edges the scheme has no label, so it must decline rather than emit
    // a bogus one from a negative char code.
    assert.strictEqual(gridLabel(-60000, 50000, meta), '—', 'west of the map should decline');
    assert.strictEqual(gridLabel(-50000, 60000, meta), '—', 'north of the map should decline');

    // gridToWorld is gridLabel's inverse (TGP map/grid slew, issue #103): the centre of the named
    // square, so labelling that point must give the same name back, in any letter case.
    for (const name of ['Aa00', 'Ig69', 'Jj99']) {
      const w = gridToWorld(name, meta);
      assert.strictEqual(gridLabel(w.x, w.z, meta), name, name + ' should round-trip through its centre');
    }
    assert.deepStrictEqual(gridToWorld('aa00', meta), { x: -49500, z: 49500 }, 'case and square centre');
    assert.strictEqual(gridToWorld('Ka00', meta), null, 'a square past the map edge should decline');
    assert.strictEqual(gridToWorld('Ig6', meta), null, 'a malformed reference should decline');
    assert.strictEqual(gridToWorld('Ig69', null), null, 'no map metadata should decline');

    // The keypad offers exactly the majors the map spans: a 100 km map is A-J by 0-9, a taller one
    // reaches letters past K (the case a fixed A-J tile set could not enter).
    assert.deepStrictEqual(gridEntryRange(meta), { z: [0, 9], x: [0, 9] }, '100 km map is A-J by 0-9');
    assert.deepStrictEqual(gridEntryRange({ w: 100000, h: 300000, ox: 50000, oy: 150000 }).z, [0, 25],
      'letters cap at Z');
    assert.strictEqual(gridEntryRange(null), null);

    // Past 100 km the easting has three digits, so every square the map labels must be enterable.
    const wide = { w: 81920, h: 81920, ox: 80000, oy: 80000 };
    for (let x = -40500; x < 40960; x += 1000) {
      const label = gridLabel(x, 0, wide), at = gridToWorld(label, wide);
      assert.ok(at && gridLabel(at.x, at.z, wide) === label, label + ' should round-trip');
      for (let n = 1; n <= label.length - 2; n++) assert.ok(gridEastingPrefix(label.slice(2, 2 + n), wide), label);
    }
    assert.strictEqual(gridToWorld('Ia040', wide), null, 'a padded third digit is not a reference');
    assert.strictEqual(gridEastingPrefix('2', wide), false, 'no easting on this map starts with 2');
    assert.strictEqual(gridEastingPrefix('104', wide), true);
    assert.strictEqual(gridEastingPrefix('1040', wide), false, 'no fourth digit');
    assert.strictEqual(gridEastingPrefix('104', meta), false, 'a 100 km map stops at two digits');

    // The label range this scheme supports: majZ indexes from 'A', so it stays alphabetic while the
    // map is under ~260km tall. Pinned so a bigger map fails here rather than rendering '[c87'
    // in the cockpit — at which point the scheme, not this assertion, is what needs revisiting.
    const tall = { w: 100000, h: 300000, ox: 50000, oy: 150000 };
    assert.strictEqual(gridLabel(-50000, 150000 - 259000, tall), 'Zj00', '259km south is still the last alphabetic row');
    assert.ok(!/^[A-Z]/.test(gridLabel(-50000, 150000 - 260000, tall)),
      'past 260km the leading letter runs off Z — the scheme needs revisiting if a map gets this tall');
  }

  // A mission running with no local aircraft chosen yet is still a real connection, not "no
  // mission" — both are a `ping` frame (no telemetry to show either way), so `missionRunning` is
  // what tells them apart (docs: TelemetryServer.SetMissionRunning).
  {
    const statuses = [];
    const src2 = new TelemetrySource({ onStatus: (cls, text) => statuses.push({ cls, text }) });
    src2._postUp = () => {};

    src2._onMessage({ data: JSON.stringify({ ping: true, missionRunning: true, soiSeq: 0 }) });
    assert.deepStrictEqual(statuses.pop(), { cls: 'connected', text: '● CONNECTED' },
      'a mission running with no aircraft yet should read as connected, not "no mission"');

    src2._onMessage({ data: JSON.stringify({ ping: true, missionRunning: false, soiSeq: 1 }) });
    assert.deepStrictEqual(statuses.pop(), { cls: 'waiting', text: '● CONNECTED — no mission' },
      'no mission running (main menu) should still read as "no mission"');

    // Absent (older/malformed payload) must default to the safe "no mission" reading, not to
    // truthy — a missing field should never look MORE connected than an explicit false.
    src2._onMessage({ data: JSON.stringify({ ping: true, soiSeq: 2 }) });
    assert.deepStrictEqual(statuses.pop(), { cls: 'waiting', text: '● CONNECTED — no mission' },
      'missing missionRunning should default to "no mission", not "connected"');
  }

  // Extension slices ride the ping too (TelemetryJson.Ping): a page whose state doesn't depend on
  // being spawned (SRS) reads them from onNoMission's second argument.
  {
    let got = null;
    const srcX = new TelemetrySource({ onNoMission: (didEnd, ping) => { got = ping; } });
    srcX._postUp = () => {};
    srcX._onMessage({ data: JSON.stringify({ ping: true, missionRunning: false, soiSeq: 0, ext: { srs: { ok: true } } }) });
    assert.deepStrictEqual(got && got.ext, { srs: { ok: true } }, 'onNoMission should hand the ping, ext and all, to the page');
  }

  const src = new TelemetrySource({});
  src._postUp = () => {};                 // no parent window outside a browser

  const errs = [];
  const realErr = console.error;
  console.error = (...a) => errs.push(a.join(' '));

  try {
    // A truncated frame must not throw out of the handler.
    assert.doesNotThrow(() => src._onMessage({ data: '{"broken": ' }), 'bad frame threw');
    assert.strictEqual(src._badFrames, 1, 'bad frame not counted');
    assert.strictEqual(errs.length, 1, 'first bad frame should log exactly once');
    assert.ok(errs[0].includes('malformed telemetry frame dropped'), `log message wrong: ${errs[0]}`);

    // A raw control character mid-string — the exact shape of the second real bug.
    assert.doesNotThrow(() => src._onMessage({ data: '{"name":"a' + String.fromCharCode(1) + 'b"}' }), 'control-char frame threw');
    assert.strictEqual(src._badFrames, 2, 'second bad frame not counted');

    // Repeats inside the window stay quiet, so a persistent bug can't bury the console.
    for (let i = 0; i < 50; i++) src._onMessage({ data: 'nope' });
    assert.strictEqual(errs.length, 1, `rate limit failed — logged ${errs.length} times`);
    assert.strictEqual(src._badFrames, 52, 'drops still counted while rate-limited');

    // THE POINT: a good frame arriving right after the bad ones is still processed, so the
    // display repaints itself instead of staying frozen.
    src._onMessage({ data: JSON.stringify({ ping: true, soiSeq: 0 }) });
    assert.ok(src._lastMsgAt > 0, 'good frame not handled after bad ones');

    // Once the window elapses a persistent bug speaks up again, carrying its running total.
    src._lastBadLogAt -= 6000;
    src._onMessage({ data: 'still bad' });
    assert.strictEqual(errs.length, 2, 'should re-log after the rate-limit window');
    assert.ok(errs[1].includes('53 total'), `running total wrong: ${errs[1]}`);
  } finally {
    console.error = realErr;
  }

  // TGP manual state and the VIEW toggle (issue #81) are top-level telemetry flags that the shell
  // forwards to the TGP iframe as `manual`/`stv`, independent of the lock overlay payload.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src3 = new TelemetrySource({});
    src3._postUp = (m) => messages.push(m);

    try {
      src3._emit({ tgpActive: true, tgpResolution: 'high', tgpQuality: 'hq', tgpManual: true, tgpStv: true, tgp: { cnt: 1 } });
      assert.deepStrictEqual(
        messages.find((m) => m.type === 'tgp'),
        { type: 'tgp', active: true, resolution: 'high', quality: 'hq', data: { cnt: 1 }, manual: true, stv: true },
        'tgpManual/tgpStv should forward to the TGP page as manual:true/stv:true');

      messages.length = 0;
      src3._emitEmpties();
      assert.deepStrictEqual(
        messages.find((m) => m.type === 'tgp'),
        { type: 'tgp', active: false, resolution: 'native', quality: 'native', data: null, manual: false, stv: false },
        'mission-end empties should clear manual/stv state');
    } finally {
      global.window = realWindow;
    }
  }

  // ADI/HSI slice (docs/adi-hsi-pages.md): the att block plus own-ship tas/alt/hdg; a frame
  // without att (no aircraft) and mission-end both send present:false.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const srcAdi = new TelemetrySource({});
    srcAdi._postUp = (m) => messages.push(m);

    try {
      srcAdi._emit({ hdg: 40, tas: 220, agl: 2580, world: { x: 0, y: 3000, z: 0 }, metric: false,
        att: { pitch: 5, roll: 25, vs: 12, g: 1.1, aoa: null, beta: null, mach: 0.67, turn: 1.2 } });
      assert.deepStrictEqual(messages.find((m) => m.type === 'adi'), {
        type: 'adi', present: true, pitch: 5, roll: 25, vs: 12, g: 1.1, aoa: null, beta: null,
        mach: 0.67, turn: 1.2, hdg: 40, tas: 220, agl: 2580, alt: 3000, metric: false });

      messages.length = 0;
      srcAdi._emit({ hdg: 40 });
      assert.deepStrictEqual(messages.find((m) => m.type === 'adi'), { type: 'adi', present: false });

      messages.length = 0;
      srcAdi._emitEmpties();
      assert.deepStrictEqual(messages.find((m) => m.type === 'adi'), { type: 'adi', present: false });
    } finally {
      global.window = realWindow;
    }
  }

  // The Next/Previous-focused locked target (issue #62, docs/tgt-cycle-focus.md) is one top-level
  // frame field that has to reach three independent feeds (TGT's 'targets', FCR's 'rdr', HSD's
  // 'hsd') unchanged, since each page compares its own contacts' ids against it. Also confirms the
  // safe default (0, "nothing focused") when an older/malformed frame omits the field entirely.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src4 = new TelemetrySource({});
    src4._postUp = (m) => messages.push(m);

    try {
      src4._emit({ focusedTargetId: 7, targets: [{ id: 1, n: 'BOGEY' }] });
      assert.strictEqual(messages.find((m) => m.type === 'targets').focusedTargetId, 7,
        'targets feed should carry the focused id');
      assert.strictEqual(messages.find((m) => m.type === 'rdr').focusedTargetId, 7,
        'rdr feed should carry the focused id');
      assert.strictEqual(messages.find((m) => m.type === 'hsd').focusedTargetId, 7,
        'hsd feed should carry the focused id');

      messages.length = 0;
      src4._emit({ targets: [] });   // field absent — the shape an older frame would still have
      assert.strictEqual(messages.find((m) => m.type === 'targets').focusedTargetId, 0,
        'missing focusedTargetId should default to 0, not undefined/NaN');
      assert.strictEqual(messages.find((m) => m.type === 'rdr').focusedTargetId, 0,
        'missing focusedTargetId should default to 0 on rdr too');
      assert.strictEqual(messages.find((m) => m.type === 'hsd').focusedTargetId, 0,
        'missing focusedTargetId should default to 0 on hsd too');
    } finally {
      global.window = realWindow;
    }
  }

  // TGT's selected-target list is built from the contact scan's own (arbitrary) order — sort it to
  // match lockedTargetIds (weaponManager.GetTargetList()'s order, TargetFocus.cs) so the table
  // visibly walks in the same order Next/Previous steps focus through.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src5 = new TelemetrySource({});
    src5._postUp = (m) => messages.push(m);

    try {
      src5._emit({
        world: { x: 0, y: 0, z: 0 },
        lockedTargetIds: [3, 1, 2],
        contacts: [
          { id: 1, t: 'ONE', x: 10, z: 0, tg: true },
          { id: 2, t: 'TWO', x: 20, z: 0, tg: true },
          { id: 3, t: 'THREE', x: 30, z: 0, tg: true },
        ],
      });
      const ids = messages.find((m) => m.type === 'targets').items.map((t) => t.id);
      assert.deepStrictEqual(ids, [3, 1, 2],
        'targets should be reordered to match lockedTargetIds, not the contact scan order');
    } finally {
      global.window = realWindow;
    }
  }

  // Each row's own TTI: lockedTargetIds/lockedTargetTti are parallel arrays. A row gets t.tti only
  // when its id has a non-negative entry; -1 must not show up as tti: -1.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src6 = new TelemetrySource({});
    src6._postUp = (m) => messages.push(m);

    try {
      src6._emit({
        world: { x: 0, y: 0, z: 0 },
        lockedTargetIds: [1, 2],
        lockedTargetTti: [7.6, -1],
        lockedTargetWpn: ['AGM-48', ''],
        contacts: [
          { id: 1, t: 'ONE', x: 10, z: 0, tg: true },
          { id: 2, t: 'TWO', x: 20, z: 0, tg: true },
        ],
      });
      const items = messages.find((m) => m.type === 'targets').items;
      assert.strictEqual(items.find((t) => t.id === 1).tti, 7.6, 'a tracked lock should carry its tti');
      assert.strictEqual(items.find((t) => t.id === 1).wpn, 'AGM-48', 'a tracked lock should carry its weapon');
      assert.strictEqual(items.find((t) => t.id === 2).tti, undefined,
        'an untracked lock (-1) should not carry a tti at all');
      assert.strictEqual(items.find((t) => t.id === 2).wpn, undefined,
        'an untracked lock should not carry a weapon');
    } finally {
      global.window = realWindow;
    }
  }

  // TGT's DETAILED flight-data columns (issue #88): hd/sp/al/h pass through from a contact onto its
  // target row unchanged, so a HasDetail-gated contact (aircraft/missile, not stale) carries real
  // values and everything else — no hd field at all, same as a ground/sea/building contact — comes
  // out hd:false with sp/al as empty strings and h as null (never a stray 0), which tgt.js's own
  // renderer treats as "no data" and shows "—" for.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src8 = new TelemetrySource({});
    src8._postUp = (m) => messages.push(m);

    try {
      src8._emit({
        world: { x: 0, y: 0, z: 0 },
        contacts: [
          { id: 1, t: 'F18', x: 10, z: 0, tg: true, hd: true, sp: '310 kt', al: '2,000 ft', h: 95 },
          { id: 2, t: 'BMP-2', x: 20, z: 0, tg: true },
        ],
      });
      const items = messages.find((m) => m.type === 'targets').items;
      const withDetail = items.find((t) => t.id === 1);
      assert.strictEqual(withDetail.hd, true, 'a HasDetail contact should carry hd through');
      assert.strictEqual(withDetail.sp, '310 kt', 'sp should pass through unchanged');
      assert.strictEqual(withDetail.al, '2,000 ft', 'al should pass through unchanged');
      assert.strictEqual(withDetail.h, 95, 'h should pass through unchanged');
      const noDetail = items.find((t) => t.id === 2);
      assert.strictEqual(noDetail.hd, false, 'a contact with no hd field should come out hd:false, not undefined');
      assert.strictEqual(noDetail.sp, '', 'sp should default to empty string, not undefined');
      assert.strictEqual(noDetail.al, '', 'al should default to empty string, not undefined');
      assert.strictEqual(noDetail.h, null, 'h should default to null, not 0 or undefined');
    } finally {
      global.window = realWindow;
    }
  }

  // disconnect() (issue #85): a live EventSource keeps its whole owning document reachable past
  // navigation, so every caller that opens one must be able to close it again on pagehide — and
  // safely, whether or not connect() ever actually ran.
  {
    const src7 = new TelemetrySource({});
    assert.doesNotThrow(() => src7.disconnect(), 'disconnect() before connect() should be a no-op, not throw');

    let closed = 0;
    src7._es = { close: () => { closed++; } };
    let clearedId = null;
    const realClearInterval = global.clearInterval;
    global.clearInterval = (id) => { clearedId = id; };
    src7._watchdog = 'fake-watchdog-id';
    try {
      src7.disconnect();
      assert.strictEqual(closed, 1, 'disconnect() should close the EventSource');
      assert.strictEqual(src7._es, null, 'disconnect() should drop the EventSource reference');
      assert.strictEqual(clearedId, 'fake-watchdog-id', 'disconnect() should clear the watchdog interval');
      assert.strictEqual(src7._watchdog, null, 'disconnect() should drop the watchdog reference');

      assert.doesNotThrow(() => src7.disconnect(), 'a second disconnect() should be safe (idempotent)');
      assert.strictEqual(closed, 1, 'a second disconnect() should not re-close an already-closed EventSource');
    } finally {
      global.clearInterval = realClearInterval;
    }
  }

  // map-frame (docs/mfd-shared-telemetry-connection.md): the raw frame/ping mirrored up so a
  // secondary MAP pane/portal can render without ever opening its own connection. didEnd on the
  // ping branch is what tells that pane whether this ping is the mission-just-ended transition or
  // just another idle ping — the same signal handleNoMission already uses locally in owner mode.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src8 = new TelemetrySource({});
    src8._postUp = (m) => messages.push(m);

    try {
      const frame = { world: { x: 0, y: 0, z: 0 } };
      src8._emit(frame);
      const frameMsg = messages.find((m) => m.type === 'map-frame');
      assert.strictEqual(frameMsg.ping, false, 'a real frame should post ping:false');
      assert.deepStrictEqual(frameMsg.data, frame, 'should carry the raw frame verbatim');

      messages.length = 0;
      src8._onMessage({ data: JSON.stringify({ ping: true, soiSeq: 0 }) });
      assert.strictEqual(messages.find((m) => m.type === 'map-frame').didEnd, false,
        'the very first ping has no prior mission to have ended');

      // A real frame puts this source "in mission"; the ping right after it is the transition
      // didEnd:true marks.
      src8._onMessage({ data: JSON.stringify({ x: 1 }) });
      messages.length = 0;
      src8._onMessage({ data: JSON.stringify({ ping: true, soiSeq: 1 }) });
      assert.strictEqual(messages.find((m) => m.type === 'map-frame').didEnd, true,
        'a ping right after a real frame should mark the mission-end transition');
    } finally {
      global.window = realWindow;
    }
  }

  // RWR's incoming-missile block must carry the player's metric/imperial preference the same way
  // HSD/FCR/OBJ's own range fields do (docs: rwr.html's message contract) — a regression here is
  // exactly what shipped once already: rng computed correctly but metric silently dropped, so the
  // page always rendered it as if it were km, regardless of the player's actual setting.
  {
    const messages = [];
    const realWindow = global.window;
    global.window = { parent: {} };
    const src9 = new TelemetrySource({});
    src9._postUp = (m) => messages.push(m);

    try {
      src9._emit({ metric: true, hdg: 0, world: { x: 0, y: 0, z: 0 }, mw: [{ x: 3000, z: 4000, st: 'R', r: 6500, tti: 12.5 }, { x: 0, z: 900, st: 'R', r: 900, tti: -1 }] });
      let mw = messages.find((m) => m.type === 'mw');
      assert.strictEqual(mw.metric, true, 'mw should carry metric:true through from the frame');
      assert.strictEqual(mw.items[0].rng, 6.5, 'rng is the frame\'s 3D range in km, not the horizontal distance');
      assert.strictEqual(mw.items[0].tti, 12.5, 'time to impact passes through');
      assert.ok(!('tti' in mw.items[1]), 'a missile that is not closing carries no tti');

      messages.length = 0;
      src9._emit({ metric: false, hdg: 0, world: { x: 0, y: 0, z: 0 }, mw: [{ x: 3000, z: 4000, st: 'R', r: 6500, tti: 12.5 }] });
      mw = messages.find((m) => m.type === 'mw');
      assert.strictEqual(mw.metric, false, 'mw should carry metric:false through from the frame too');

      messages.length = 0;
      src9._emit({ hdg: 0, world: { x: 0, y: 0, z: 0 }, mw: [] });
      mw = messages.find((m) => m.type === 'mw');
      assert.strictEqual(mw.metric, false, 'missing metric on the frame should default to false, not undefined');
    } finally {
      global.window = realWindow;
    }
  }

  // Battle damage (docs/battle-damage.md): the server sends sysdmg only on connect and on change, and
  // the on-connect copy can reach this tap before the shell listens. The tap keeps the last one and
  // replays it on the shell's held-request; with nothing received yet it stays quiet.
  {
    const messages = [];
    const listeners = {};
    const realWindow = global.window, realES = global.EventSource;
    global.window = { parent: {} };
    global.EventSource = class { constructor() {} addEventListener(t, fn) { listeners[t] = fn; } close() {} };
    const srcD = new TelemetrySource({});
    srcD._postUp = (m) => messages.push(m);
    try {
      srcD.connect();
      srcD.rebroadcastHeld();
      assert.strictEqual(messages.length, 0, 'no status received yet: nothing to replay');

      const status = { on: true, radar: 'none', tgp: 'fail', laser: 'fail' };
      listeners.sysdmg({ data: JSON.stringify(status) });
      listeners.hello({ data: '{"cid":"c1"}' });
      listeners['master-mode']({ data: '{"active":1}' });
      listeners.screens({ data: '{"screens":[]}' });
      messages.length = 0;
      srcD.rebroadcastHeld();
      assert.deepStrictEqual(messages, [
        { type: 'sysdmg-push', data: status },
        { type: 'soi-cid', cid: 'c1' },
        { type: 'master-mode-push', data: { active: 1 } },
        { type: 'screens-push', data: { screens: [] } },
      ], 'replays the last of each');
    } finally {
      srcD.disconnect();
      global.window = realWindow;
      global.EventSource = realES;
    }
  }

  console.log('telemetry-source.test.js: OK');
})();
