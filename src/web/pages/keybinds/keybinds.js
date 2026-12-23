// Extended-keybinds page. Renders the plugin's bind registry (/keybinds-config) as grouped tables
// beside a section rail, with the plain on/off settings as tiles above them, and writes changes
// back over keybind.* commands. Keyboard capture happens here in the browser (KeyboardEvent.code →
// Unity KeyCode name); joystick capture is armed plugin-side and the result arrives via the shell's
// relayed SSE snapshot. See keybinds.html header + docs/keybinds-page.md.

var rowsEl  = document.getElementById('kb-rows');
var panelEl = document.getElementById('kb-panel');
var mainEl  = document.getElementById('kb-main');
var findEl  = document.getElementById('kb-find');

// Embedded in a shell (classic #page-frame or an F-35 portal) rather than opened standalone? Then
// the shell's own MAIN key is the way back, so drop the in-page back link — it's redundant, and it
// points at '/', which would reload the whole shell instead of just closing the page.
if (window.parent !== window) {
  var back = document.querySelector('.kb-back');
  if (back) back.parentNode.remove();   // its slot too, so the title sits at the edge
}

var serverBinds = [];    // last /keybinds-config payload's binds (the game PC's)
var binds     = [];      // what the page shows: serverBinds, with the shown keyboard layer's keys and device's buttons
var layers    = [];      // keyboard layers (KeyLayerStore), from the same payload
var layerId   = '';      // this browser's layer id (RemoteKeybinds.readLayer), '' = the game PC
var devices   = [];      // joystick profiles, one per controller (DeviceProfileStore), from the same payload
var newDevices = [];     // connected controllers with no profile yet: [{key, name}]
var deviceId  = '';      // the profile the joystick column shows, '' = every connected device
var notes     = {};      // per-section shared-behaviour note, keyed by the server's section title
var capturing = null;    // plugin-side joy/axis capture: bind id or null (server state, mirrored)
var capturingKind = null; // 'joy' | 'axis' | null — which capture `capturing` refers to
var kbCapture = null;    // browser-side keyboard capture: bind id or null (local state)
var kbPending = null;    // modifiers held so far during that capture ("ALT+…"), or null
var bgInput   = false;   // InputWhenGameUnfocused — a plain setting, not a bind (server state)
var remoteKeybinds = false;  // per-browser remote-listening toggle (localStorage, not server state)
var remoteKeybindsSamePc = false;
// Start-state settings (docs/radar-master-arms.md, docs/power-toggle.md) — plain settings, not
// binds, default true (today's behaviour) until the first /keybinds-config bootstrap.
var radarOnOnStart      = true;
var engineOnOnStart     = true;
var masterArmsOnOnStart = true;
var powerOnOnStart      = true;
// HudCombatModeFilters' own on/off switch — default OFF, unlike the four above.
var hudFiltersOnCombatMode = false;
// Battle damage (docs/battle-damage.md) — also default OFF.
var battleDamage = false;
var query     = '';      // lower-cased search text; '' shows everything
// "Find by key press": the search text came from a pressed key or button, so it filters to the binds
// using exactly that (a typed "g" would match every name containing a g). Dropped as soon as the
// text is edited.
var SEARCH_ID = '__search__';   // the capture id the plugin's search probe uses (Keybinds.SearchProbeId)
var exactBinding = null;        // {text, test(bind)} or null
var pressSeq = null;            // last seen cfg.lastPress.seq
var conflict = null;            // cfg.conflict: an assignment waiting on keep / replace / cancel
var lastJson  = '';      // skip re-render when nothing changed
var rejectSeq = null;    // last seen cfg.rejected.seq (KeybindConflict.cs refusals)
var lastSetKind = {};    // bind id → 'key' | 'joy': which cell the last assignment came from
var capturePollTimer = null;
var commandResyncTimer = null;

// A push follows every accepted server mutation. The delayed one-shot GET also repairs optimistic
// UI if a command is rejected or this page is standalone; rapid edits share one timer.
function sendConfigCommand(cmd, args) {
  var request = sendCommand(cmd, args);
  clearTimeout(commandResyncTimer);
  commandResyncTimer = setTimeout(refresh, 1200);
  return request;
}

// ── Settings tiles ───────────────────────────────────────────────────────────────────────────
// Plain on/off settings, one tile each. `cmd` is the server command that persists it; the remote
// listener has none — it's per browser (localStorage, docs/remote-keybinds.md), so it still works
// while the panel is .unavailable.
var REMOTE_KEYBINDS_STORAGE = 'noxmfd.remoteKeybinds.enabled';

function readRemoteKeybinds() {
  try { return localStorage.getItem(REMOTE_KEYBINDS_STORAGE) === '1'; }
  catch (e) { return false; }
}

function writeRemoteKeybinds(on) {
  try { localStorage.setItem(REMOTE_KEYBINDS_STORAGE, on ? '1' : '0'); } catch (e) {}
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: 'remote-keybinds-enabled', enabled: !!on }, '*');
  }
}

var SETTING_GROUPS = [
  { t: 'INPUT & DISPLAY', note: '' },
  { t: 'ON AT SPAWN', note: 'Which systems start on in a new aircraft. The ON/OFF binds are in 01 Systems.' }
];
var SETTINGS = [
  { grp: 1, label: 'RADAR', icon: 'radar', cmd: 'keybind.set-radar-on-start',
    desc: 'OFF: radar starts off, arm it yourself.',
    get: function () { return radarOnOnStart; }, set: function (v) { radarOnOnStart = v; } },
  { grp: 1, label: 'ENGINE', icon: 'engine', cmd: 'keybind.set-engine-on-start',
    desc: 'OFF: engine starts off, start it yourself.',
    get: function () { return engineOnOnStart; }, set: function (v) { engineOnOnStart = v; } },
  { grp: 1, label: 'MASTER ARM', icon: 'arm', cmd: 'keybind.set-master-arms-on-start',
    desc: 'OFF: guns, missiles and bombs blocked until you arm.',
    get: function () { return masterArmsOnOnStart; }, set: function (v) { masterArmsOnOnStart = v; } },
  { grp: 1, label: 'POWER', icon: 'power', cmd: 'keybind.set-power-on-start',
    desc: 'OFF: no in-cockpit HUD until you power up.',
    get: function () { return powerOnOnStart; }, set: function (v) { powerOnOnStart = v; } },
  { grp: 0, label: 'UNFOCUSED INPUT', icon: 'stick', cmd: 'keybind.set-bg-input', title: 'Input when game unfocused',
    desc: 'Keeps your HOTAS live while this browser has focus. ON on the game PC (an extra-monitor tablet counts), OFF on a tablet or phone running its own browser.',
    get: function () { return bgInput; }, set: function (v) { bgInput = v; } },
  { grp: 0, label: 'REMOTE KEYBINDS', icon: 'remote', title: 'Listen for keybinds (remote)',
    desc: 'This browser sends your keybinds to the game. For a second device; enable on one browser only.',
    warn: 'This browser appears to be on the game PC. Enabling can double-fire inputs.',
    get: function () { return remoteKeybinds; },
    set: function (v) { remoteKeybinds = v; writeRemoteKeybinds(v); } },
  { grp: 0, label: 'HUD BY MODE', icon: 'filter', cmd: 'keybind.set-hud-filters-on-combat-mode', title: 'Combat mode drives HUD filters',
    desc: 'A/A or A/G forces the HUD page preset; idle restores your own.',
    get: function () { return hudFiltersOnCombatMode; }, set: function (v) { hudFiltersOnCombatMode = v; } },
  { grp: 0, label: 'BATTLE DAMAGE', icon: 'damage', cmd: 'keybind.set-battle-damage',
    desc: 'A page goes offline when its system is destroyed: RDR and HSD with the radar, TGP with the targeting camera.',
    get: function () { return battleDamage; }, set: function (v) { battleDamage = v; } }
];

var SVG_NS = 'http://www.w3.org/2000/svg';
var ICON_PATHS = {
  radar:  ['M4 20a16 16 0 0 1 16-16', 'M8.5 20A11.5 11.5 0 0 1 20 8.5', 'M13 20a7 7 0 0 1 7-7'],
  engine: ['M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.6 1.4-4.2 2.6-5.4.4 1.9 1.4 2.9 2.4 3.4-.6-3 .1-5.6 0-8z'],
  arm:    ['M12 2v5M12 17v5M2 12h5M17 12h5'],
  power:  ['M12 3v8', 'M6.6 6.6a7.5 7.5 0 1 0 10.8 0'],
  stick:  ['M5 21h14', 'M8 21v-3h8v3', 'M12 18V8'],
  remote: ['M8.5 9.5a5 5 0 0 0 0 7M15.5 9.5a5 5 0 0 1 0 7M5.6 6.6a9 9 0 0 0 0 12.8M18.4 6.6a9 9 0 0 1 0 12.8'],
  filter: ['M4 7h10M18 7h2M4 17h4M12 17h8'],
  damage: ['M3 5h18v14H3z', 'M13 5l-3 6h4l-3 8']
};
// Circles that finish an icon's path set: [cx, cy, r]
var ICON_CIRCLES = {
  radar: [[20, 20, 1.2]], arm: [[12, 12, 7]], stick: [[12, 6, 3]], remote: [[12, 13, 1.6]],
  filter: [[16, 7, 2], [10, 17, 2]]
};

function svgEl(tag, attrs) {
  var el = document.createElementNS(SVG_NS, tag);
  for (var k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function iconEl(name) {
  var svg = svgEl('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  (ICON_PATHS[name] || []).forEach(function (d) { svg.appendChild(svgEl('path', { d: d })); });
  (ICON_CIRCLES[name] || []).forEach(function (c) { svg.appendChild(svgEl('circle', { cx: c[0], cy: c[1], r: c[2] })); });
  return svg;
}

function textEl(tag, cls, text) {
  var el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function settingTile(st) {
  var on = st.get();
  var wrap = document.createElement('div');
  wrap.className = 'kb-set';

  var tile = document.createElement('button');
  tile.className = 'lit kb-tile' + (on ? ' on' : '');
  tile.title = st.title || st.label;
  tile.setAttribute('aria-pressed', on ? 'true' : 'false');
  var lbl = document.createElement('span');
  lbl.className = 'lbl';
  lbl.appendChild(iconEl(st.icon));
  lbl.appendChild(document.createTextNode(st.label));
  tile.appendChild(lbl);
  tile.onclick = function () {
    var next = !st.get();
    if (st.cmd) sendConfigCommand(st.cmd, { on: next }).catch(function () {});
    st.set(next);   // optimistic: the follow-up snapshot reconciles server truth
    renderSettings();
  };
  wrap.appendChild(tile);

  wrap.appendChild(textEl('div', 'kb-set-desc', st.desc));
  if (st.warn) {
    var warn = textEl('div', 'kb-warning' + (remoteKeybindsSamePc ? ' shown' : ''), st.warn);
    wrap.appendChild(warn);
  }
  return wrap;
}

function renderSettings() {
  var host = document.getElementById('kb-settings');
  host.textContent = '';
  if (query) return;   // searching is for binds; the tiles would only get in the way
  host.appendChild(groupHead('', '00', 'SETTINGS', SETTINGS.length + ''));
  SETTING_GROUPS.forEach(function (g, gi) {
    var box = document.createElement('div');
    box.className = 'kb-set-group';
    var head = document.createElement('div');
    head.className = 'kb-section-head';
    head.appendChild(textEl('h3', 'kb-section-t', g.t));
    if (g.note) head.appendChild(textEl('span', 'kb-note', g.note));
    box.appendChild(head);
    var tiles = document.createElement('div');
    tiles.className = 'kb-set-tiles';
    SETTINGS.forEach(function (st) { if (st.grp === gi) tiles.appendChild(settingTile(st)); });
    box.appendChild(tiles);
    host.appendChild(box);
  });
  fitTiles();
}

// Sizes every tile to the widest label plus the tile's own side padding (2 x 18px + 2px border).
// Measured rather than declared because the label width depends on the loaded font; the font-ready
// hook below re-fits once it arrives.
function fitTiles() {
  var widest = 0;
  document.querySelectorAll('#kb-settings .kb-tile .lbl').forEach(function (l) {
    widest = Math.max(widest, Math.ceil(l.getBoundingClientRect().width));
  });
  if (!widest) return;
  document.querySelectorAll('#kb-settings .kb-set-tiles').forEach(function (t) {
    t.style.setProperty('--kb-tile-w', (widest + 38) + 'px');
  });
}
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTiles);

// Key naming (KeyboardEvent.code → Unity KeyCode name, and its compact display form) lives in
// keybinds-keymap.js, pure and unit-checked.
var displayName = KeybindsKeymap.displayName;
var sourceText = KeybindsGroups.sourceText;

// ── Render ───────────────────────────────────────────────────────────────────────────────────
function keyCell(bind) {
  var wrap = document.createElement('div');
  wrap.className = 'kb-cell';

  var val = document.createElement('button');
  val.className = 'kb-val';
  if (kbCapture === bind.id) { val.textContent = kbPending || 'PRESS A KEY…'; val.className += ' capturing'; }
  else if (!bind.key)        { val.textContent = '—'; val.className += ' unbound'; }
  else val.textContent = displayName(bind.key);
  val.onclick = function () { keyCellClick(bind.id); };

  wrap.appendChild(val);
  wrap.appendChild(clearButton(!!bind.key, function () {
    if (kbCapture === bind.id) kbCapture = null;
    if (inLayer(bind.id)) { setLayerKey(bind.id, ''); return; }
    sendConfigCommand('keybind.set-key', { bind: bind.id, key: '' }).catch(function () {});
    bind.key = '';   // optimistic: the follow-up snapshot reconciles server truth
    render();
  }));
  return wrap;
}

function clearButton(bound, onClear) {
  var clear = document.createElement('button');
  clear.className = 'kb-clear' + (bound ? ' bound' : '');
  clear.textContent = '×';
  clear.title = 'clear';
  clear.onclick = function (e) { e.stopPropagation(); onClear(); };
  return clear;
}

// The joystick column: one line per device that has the function, each with its own clear. `kind` is
// 'joy', or 'axis' for an axis-only row (docs/map-cursor.md — Cursor Horizontal/Vertical/Zoom), whose
// lines carry an invert toggle too. Clicking any line listens: the button lands on the device it is
// pressed on, whichever line was clicked.
function sourceCell(bind, kind) {
  var wrap = document.createElement('div');
  wrap.className = 'kb-cells';
  var list = bind[kind], click = kind === 'joy' ? joyCellClick : axisCellClick;
  var listening = capturing === bind.id && capturingKind === kind;

  (listening || !list.length ? [null] : list).forEach(function (src) {
    var line = document.createElement('div');
    line.className = 'kb-cell';
    var val = document.createElement('button');
    val.className = 'kb-val';
    if (listening) { val.textContent = kind === 'joy' ? 'PRESS A BUTTON…' : 'MOVE THE AXIS…'; val.className += ' capturing'; }
    else if (!src) { val.textContent = '—'; val.className += ' unbound'; }
    // carries the device number ("J2 B55"): with several controllers the index alone is ambiguous
    else { val.textContent = sourceText(src); val.title = KeybindsGroups.sourceTitle(src, devices); }
    val.onclick = function () { click(bind.id); };
    line.appendChild(val);

    var profile = src ? { bind: bind.id, group: src.d ? devices[src.d - 1].id : 'any' } : null;
    if (kind === 'axis' && src) {
      var invert = document.createElement('button');
      invert.className = 'kb-invert' + (src.inv ? ' on' : '');
      invert.textContent = 'INV';
      invert.title = 'flip axis polarity';
      invert.setAttribute('aria-pressed', src.inv ? 'true' : 'false');
      invert.onclick = function (e) {
        e.stopPropagation();
        src.inv = !src.inv;   // optimistic, like the clear below
        sendConfigCommand('keybind.set-axis-invert', Object.assign({ on: src.inv }, profile)).catch(function () {});
        render();
      };
      line.appendChild(invert);
    }
    line.appendChild(clearButton(!!src, function () {
      if (!src) return;
      sendConfigCommand('keybind.clear-' + kind, profile).catch(function () {});
      bind[kind] = list.filter(function (o) { return o !== src; });   // optimistic
      render();
    }));
    wrap.appendChild(line);
  });
  return wrap;
}

function buildRow(b) {
  var row = document.createElement('div');
  row.className = 'kb-row';
  row.dataset.bindId = b.id;   // lets flashRejected find this row
  var fn = document.createElement('div');
  fn.className = 'kb-fn';
  fn.appendChild(textEl('span', 'kb-name', b.label.toUpperCase()));
  var desc = textEl('span', 'kb-desc', b.description || '');
  desc.title = b.description || '';
  fn.appendChild(desc);
  row.appendChild(fn);
  if (b.axis && b.key === undefined) {
    row.appendChild(textEl('span', 'kb-na', 'AXIS ONLY'));
    row.appendChild(sourceCell(b, 'axis'));
  } else if (b.key !== undefined && !b.joy) {
    // Key-only row (e.g. SAVE/LOAD LAYOUT): browser-side only, deliberately no joystick/HOTAS option.
    // Not part of a keyboard layer: every browser uses the game PC's key for it.
    row.appendChild(activeLayer() && !RemoteKeybinds.isRemoteBind(b.id)
      ? textEl('span', 'kb-na', (b.key ? displayName(b.key) + ' · ' : '') + 'SET IN DEFAULT')
      : keyCell(b));
    row.appendChild(textEl('span', 'kb-na', 'KEYBOARD ONLY'));
  } else {
    row.appendChild(keyCell(b));
    row.appendChild(sourceCell(b, 'joy'));
  }
  return row;
}

// A numbered group header: the rail links to it by id.
function groupHead(id, n, t, count) {
  var head = document.createElement('div');
  head.className = 'kb-group-head';
  if (id) head.id = id;
  head.appendChild(textEl('span', 'kb-group-n', n));
  head.appendChild(textEl('h2', 'kb-group-t', t));
  head.appendChild(textEl('span', 'kb-group-c', count));
  return head;
}

function railLink(cls, targetId, parts) {
  var a = document.createElement('a');
  a.className = cls;
  if (cls === 'kb-rail-g') a.title = parts[1][1];   // the collapsed strip shows only the number
  a.href = '#' + targetId;
  parts.forEach(function (p) { a.appendChild(textEl('span', p[0], p[1])); });
  return a;
}

function renderRail(groups) {
  var rail = document.getElementById('kb-rail-links');
  rail.textContent = '';
  var set = document.createElement('div');
  set.className = 'kb-rail-group';
  set.appendChild(railLink('kb-rail-g', 'kb-settings', [['n', '00'], ['t', 'SETTINGS'], ['c', SETTINGS.length + '']]));
  SETTING_GROUPS.forEach(function (g, gi) {
    var n = SETTINGS.filter(function (s) { return s.grp === gi; }).length;
    set.appendChild(railLink('kb-rail-s', 'kb-settings', [['', g.t], ['', n + '']]));
  });
  rail.appendChild(set);
  groups.forEach(function (g) {
    var box = document.createElement('div');
    box.className = 'kb-rail-group';
    box.appendChild(railLink('kb-rail-g', 'kb-g-' + g.id, [['n', g.n], ['t', g.t], ['c', g.bound + '/' + g.all]]));
    var bar = document.createElement('div');
    bar.className = 'kb-rail-bar';
    var fill = document.createElement('div');
    fill.style.width = Math.round(100 * g.bound / g.all) + '%';
    bar.appendChild(fill);
    box.appendChild(bar);
    g.secs.forEach(function (s) {
      box.appendChild(railLink('kb-rail-s', 'kb-s-' + s.id, [['', s.t], ['', s.bound + '/' + s.rows.length]]));
    });
    rail.appendChild(box);
  });
}

// Whether a bind belongs in the filtered list.
function matchesQuery(b) {
  if (exactBinding && findEl.value === exactBinding.text) return exactBinding.test(b);
  return KeybindsGroups.searchText(b, displayName).indexOf(query) >= 0;
}

function render() {
  var groups = KeybindsGroups.build(binds, notes);
  var all = 0, bound = 0;
  groups.forEach(function (g) { all += g.all; bound += g.bound; });
  document.getElementById('kb-count').textContent = bound + ' / ' + all + ' BOUND';
  renderRail(groups);
  renderSettings();
  renderLayer();
  renderDevices();

  rowsEl.textContent = '';
  var shown = 0;
  groups.forEach(function (g) {
    var secs = g.secs.map(function (s) {
      return { s: s, rows: query ? s.rows.filter(matchesQuery) : s.rows };
    }).filter(function (x) { return x.rows.length; });
    if (!secs.length) return;

    var box = document.createElement('section');
    box.className = 'kb-group';
    box.appendChild(groupHead('kb-g-' + g.id, g.n, g.t, g.bound + ' BOUND'));
    var cols = document.createElement('div');
    cols.className = 'kb-head';
    ['FUNCTION', 'KEYBOARD', 'JOYSTICK / HOTAS'].forEach(function (t) { cols.appendChild(textEl('span', '', t)); });
    box.appendChild(cols);
    secs.forEach(function (x) {
      var s = document.createElement('div');
      s.className = 'kb-section';
      s.id = 'kb-s-' + x.s.id;
      var head = document.createElement('div');
      head.className = 'kb-section-head';
      head.appendChild(textEl('h3', 'kb-section-t', x.s.t));
      if (x.s.note) head.appendChild(textEl('span', 'kb-note', x.s.note));
      s.appendChild(head);
      x.rows.forEach(function (b) { s.appendChild(buildRow(b)); shown++; });
      box.appendChild(s);
    });
    rowsEl.appendChild(box);
  });
  document.getElementById('kb-none').classList.toggle('shown', !!query && !shown);
  renderFindPress();
}

// The rail collapses to an icon strip (services/rail-collapse.js).
railCollapse(document.getElementById('kb-rail'), document.getElementById('kb-rail-toggle'), 'noxmfd.keybinds.railCollapsed');

// The rail's links scroll the column rather than navigate: the page is usually inside a shell
// frame, where a hash change has nothing useful to do.
document.querySelector('.kb-rail').addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  var target = document.getElementById(a.getAttribute('href').slice(1));
  if (target) target.scrollIntoView({ block: 'start' });
});

findEl.addEventListener('input', function () {
  query = findEl.value.trim().toLowerCase();
  render();
});

// ── Find by key press ────────────────────────────────────────────────────────────────────────
// The button listens like a bind cell: a keyboard key is read here, a joystick button by the
// plugin's search probe (keybind.arm-joy with SEARCH_ID). Whichever comes first fills the search.
var findPressEl = document.getElementById('kb-find-press');

function renderFindPress() {
  var armed = kbCapture === SEARCH_ID;
  findPressEl.textContent = armed ? (kbPending || 'PRESS KEY / BUTTON…') : 'FIND BY KEY PRESS';
  findPressEl.classList.toggle('capturing', armed);
}

function setPressSearch(text, test) {
  findEl.value = text;
  query = text.toLowerCase();
  exactBinding = { text: text, test: test };
  render();
}

// Ends the listening state on both sides, whichever of them is still armed.
function stopPressSearch() {
  if (kbCapture === SEARCH_ID) kbCapture = null;
  kbPending = null;
  if (capturing === SEARCH_ID) {
    capturing = null;
    capturingKind = null;
    sendConfigCommand('keybind.cancel-joy', {}).catch(function () {});
  }
  updateCaptureFallback();
}

findPressEl.onclick = function () {
  if (kbCapture === SEARCH_ID) { stopPressSearch(); render(); return; }
  if (capturing) sendConfigCommand('keybind.cancel-joy', {}).catch(function () {});
  kbCapture = SEARCH_ID;
  kbPending = null;
  capturing = SEARCH_ID;
  capturingKind = 'joy';
  sendConfigCommand('keybind.arm-joy', { bind: SEARCH_ID }).catch(function () {});
  render();
  updateCaptureFallback();
};

// ── Clash prompt ─────────────────────────────────────────────────────────────────────────────
// The plugin holds an assignment that would give a key or button another bind already uses; this asks
// what to do with it. KEEP BOTH leaves it on every bind, REPLACE moves it to this one, CANCEL drops it.
var conflictEl = document.getElementById('kb-conflict');

function conflictValue(c) {
  return c.kind === 'key' ? displayName(c.key) : c.button;
}

function showConflict(c) {
  var same = JSON.stringify(c) === JSON.stringify(conflict);
  conflict = c || null;
  conflictEl.hidden = !conflict;
  if (!conflict || same) return;
  var noun = conflict.kind === 'key' ? 'KEY' : 'BUTTON';
  document.getElementById('kb-conflict-title').textContent = noun + ' ALREADY IN USE';
  var body = document.getElementById('kb-conflict-body');
  body.textContent = '';
  var intro = document.createElement('div');
  var v = document.createElement('strong');
  v.textContent = conflictValue(conflict);
  intro.appendChild(v);
  intro.appendChild(document.createTextNode(' is already bound to:'));
  body.appendChild(intro);
  var list = document.createElement('ul');
  conflict.with.forEach(function (l) { var li = document.createElement('li'); li.textContent = l.toUpperCase(); list.appendChild(li); });
  body.appendChild(list);
  var tip = document.createElement('div');
  tip.textContent = 'Keep both and one press does all of them. Replace moves it to ' + conflict.label.toUpperCase() + '.';
  body.appendChild(tip);
  document.getElementById('kb-conflict-cancel').focus();
}

function resolveConflict(action) {
  if (!conflict) return;
  if (conflict.local) {
    var c = conflict, layer = activeLayer();
    conflict = null;
    conflictEl.hidden = true;
    if (layer && action !== 'cancel') {
      if (action === 'replace')
        c.ids.forEach(function (o) {
          if (RemoteKeybinds.isRemoteBind(o)) sendConfigCommand('keylayer.set-key', { group: layer.id, bind: o, key: '' }).catch(function () {});
        });
      sendConfigCommand('keylayer.set-key', { group: layer.id, bind: c.bind, key: c.key }).catch(function () {});
    }
    return;
  }
  sendConfigCommand('keybind.resolve', { group: action }).catch(function () {});
  conflict = null;
  conflictEl.hidden = true;
}

conflictEl.addEventListener('click', function (e) {
  var act = e.target.getAttribute && e.target.getAttribute('data-act');
  if (act) resolveConflict(act);
});
document.addEventListener('keydown', function (e) {
  if (conflict && e.key === 'Escape') { e.preventDefault(); resolveConflict('cancel'); }
});

// ── Dialog ───────────────────────────────────────────────────────────────────────────────────
// One prompt for IMPORT, the keyboard layers and the device profiles. opts: title, lines (text rows),
// input ({value, placeholder}) or none, select ([{value, text}]) or none, ok (button text; none =
// nothing to confirm, CANCEL only), alt (a second confirming button) or none, validate(text) → error
// text or '', onOk(text). With a select, validate and onOk get its value instead of the typed text,
// and true as second argument when `alt` was pressed.
var dlgEl = document.getElementById('kb-dlg');
var dlgInput = document.getElementById('kb-dlg-input');
var dlgSelect = document.getElementById('kb-dlg-select');
var dlgOk = document.getElementById('kb-dlg-ok');
var dlgAlt = document.getElementById('kb-dlg-alt');
var dlgOpts = null;

function openDlg(opts) {
  dlgOpts = opts;
  document.getElementById('kb-dlg-title').textContent = opts.title;
  var body = document.getElementById('kb-dlg-body');
  body.textContent = '';
  (opts.lines || []).forEach(function (t) { body.appendChild(textEl('div', '', t)); });
  dlgInput.hidden = !opts.input;
  dlgInput.value = opts.input ? opts.input.value || '' : '';
  dlgInput.placeholder = opts.input ? opts.input.placeholder || '' : '';
  dlgSelect.hidden = !opts.select;
  fillSelect(dlgSelect, opts.select || []);
  document.getElementById('kb-dlg-error').textContent = '';
  dlgAlt.hidden = !opts.alt;
  dlgAlt.textContent = opts.alt || '';
  dlgOk.hidden = !opts.ok;
  dlgOk.textContent = opts.ok || '';
  dlgEl.hidden = false;
  if (opts.input) { dlgInput.focus(); dlgInput.select(); }
  else if (opts.select) dlgSelect.focus();
  else (opts.ok ? dlgOk : document.getElementById('kb-dlg-cancel')).focus();
}

function fillSelect(el, options) {
  el.textContent = '';
  options.forEach(function (x) {
    var o = document.createElement('option');
    o.value = x.value;
    o.textContent = x.text;
    el.appendChild(o);
  });
}

function closeDlg() { dlgOpts = null; dlgEl.hidden = true; }

function confirmDlg(alt) {
  var opts = dlgOpts;
  if (!opts || !opts.ok) return;
  var text = opts.select ? dlgSelect.value : dlgInput.value.trim();
  var problem = opts.validate ? opts.validate(text, alt) : '';
  if (problem) { document.getElementById('kb-dlg-error').textContent = problem; return; }
  closeDlg();
  opts.onOk(text, alt);
}

dlgOk.onclick = function () { confirmDlg(false); };
dlgAlt.onclick = function () { confirmDlg(true); };
document.getElementById('kb-dlg-cancel').onclick = closeDlg;
document.addEventListener('keydown', function (e) {
  if (dlgEl.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeDlg(); }
  else if (e.key === 'Enter' && e.target === dlgInput) { e.preventDefault(); confirmDlg(false); }
});

// ── Export / import ──────────────────────────────────────────────────────────────────────────
// Both act on the layer shown. On DEFAULT, EXPORT is a plain download link; a layer's file is the
// game PC's with the layer's keys swapped in (KeybindsFile.withLayerKeys), so any file imports
// anywhere. IMPORT reads the picked file here and checks it first (KeybindsFile.check), then asks
// before replacing anything: the plugin backs its file up, but only one generation.
var importFile = document.getElementById('kb-import-file');

// Downloads the game PC's file after `change` (text → text), named after `name`.
function exportChanged(name, change) {
  fetch('/keybinds-export', { cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('/keybinds-export HTTP ' + r.status);
    return r.text();
  }).then(function (text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([change(text)], { type: 'application/json' }));
    a.download = 'noxmfd-keybinds-' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export') + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 0);
  }).catch(function (err) {
    console.warn('KEY: export failed', err);
    openDlg({ title: 'EXPORT KEYBINDS', lines: ["COULDN'T READ THE KEYBINDS FROM THE GAME PC."], ok: null });
  });
}

document.getElementById('kb-export').onclick = function (e) {
  var layer = activeLayer(); if (!layer) return;
  e.preventDefault();
  exportChanged(layer.name, function (text) { return KeybindsFile.withLayerKeys(text, layer.keys, RemoteKeybinds.isRemoteBind); });
};

document.getElementById('kb-import').onclick = function () { importFile.value = ''; importFile.click(); };
importFile.onchange = function () {
  var f = importFile.files && importFile.files[0];
  if (f) f.text().then(showImport, function () { showImport(''); });
};

function showImport(text) {
  var ids = serverBinds.map(function (b) { return b.id; });
  var r = KeybindsFile.check(text, ids);
  var layer = activeLayer();
  var keys = layer && !r.error ? KeybindsFile.layerKeys(r.text, ids, RemoteKeybinds.isRemoteBind) : null;
  var n = keys ? Object.keys(keys).length : r.known;
  var error = r.error || (keys && !n ? 'NO KEYBOARD KEYS FOR A LAYER IN THIS FILE' : '');
  openDlg({
    title: 'IMPORT KEYBINDS' + (layer ? ' INTO ' + layer.name.toUpperCase() : ''),
    lines: error ? [error]
      : (n ? ['Replaces the ' + (layer || r.names.length ? 'keyboard keys' : 'keybinds') + ' of ' + n + ' function' + (n === 1 ? '' : 's') + " with the file's.",
              "Functions the file doesn't list keep theirs."] : [])
          .concat(!layer && r.names.length ? ['Replaces the joystick binds of: ' + r.names.join(', ').toUpperCase() + '. Other devices keep theirs.'] : [])
          .concat(r.unknown ? [r.unknown + ' entr' + (r.unknown === 1 ? 'y' : 'ies') + " this version doesn't have will be skipped."] : []),
    ok: error ? null : 'IMPORT',
    onOk: function () {
      if (layer) { sendConfigCommand('keylayer.import', { group: layer.id, text: JSON.stringify(keys) }).catch(function () {}); return; }
      if (n) sendConfigCommand('keybind.import', { text: r.text }).catch(function () {});
      r.profiles.forEach(function (t) { sendConfigCommand('deviceprofile.import', { text: t }).catch(function () {}); });
    }
  });
}

// ── Keyboard layers (docs/keyboard-layers.md) ────────────────────────────────────────────────
// The picker chooses whose keyboard keys this browser's remote listener uses AND which keys the
// page edits: the game PC's, or a layer stored on the game PC. Only binds the listener can send
// (RemoteKeybinds.isRemoteBind) take a key in a layer; joystick/HOTAS binds always belong to the
// game PC and stay editable here as usual.
var MAX_LAYERS = 8;                    // KeyLayerStore.MaxLayers
var DEFAULT_LAYER = 'DEFAULT';         // KeyLayerStore.DefaultName
var layerEl = document.querySelector('.kb-layer');
var layerPick = document.getElementById('kb-layer-pick');

function activeLayer() { return RemoteKeybinds.findLayer(layers, layerId); }
function inLayer(id) { return !!activeLayer() && RemoteKeybinds.isRemoteBind(id); }
function deriveBinds() { binds = KeybindsGroups.viewBinds(RemoteKeybinds.layerBinds(serverBinds, activeLayer()), devices, deviceId); }

function renderLayer() {
  var layer = activeLayer();
  fillSelect(layerPick, [{ id: '', name: DEFAULT_LAYER }].concat(layers).map(function (l) { return { value: l.id, text: l.name.toUpperCase() }; }));
  layerPick.value = layer ? layer.id : '';
  layerEl.classList.toggle('on', !!layer);
  document.getElementById('kb-layer-new').disabled = layers.length >= MAX_LAYERS;
  document.getElementById('kb-layer-rename').hidden = !layer;
  document.getElementById('kb-layer-delete').hidden = !layer;
}

function selectLayer(id) {
  layerId = id || '';
  RemoteKeybinds.setLayer(layerId);
  kbCapture = null;
  deriveBinds();
  render();
}

function validLayerName(exceptId) {
  return function (name) {
    if (!name) return 'ENTER A NAME';
    var taken = [DEFAULT_LAYER].concat(layers.filter(function (l) { return l.id !== exceptId; }).map(function (l) { return l.name; }));
    return taken.some(function (t) { return t.toUpperCase() === name.toUpperCase(); }) ? 'NAME IN USE' : '';
  };
}

layerPick.onchange = function () { selectLayer(layerPick.value); };

document.getElementById('kb-layer-new').onclick = function () {
  openDlg({
    title: 'NEW KEYBOARD LAYER',
    lines: ['A layer gives another device its own keyboard keys.',
            'It starts as a copy of ' + (activeLayer() ? activeLayer().name.toUpperCase() : DEFAULT_LAYER) + '.'],
    input: { placeholder: 'LAYER NAME' }, ok: 'CREATE', validate: validLayerName(null),
    onOk: function (name) {
      var keys = {};
      binds.forEach(function (b) { if (b.key && RemoteKeybinds.isRemoteBind(b.id)) keys[b.id] = b.key; });
      var id = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      sendConfigCommand('keylayer.create', { group: id, wname: name, text: JSON.stringify(keys) }).catch(function () {});
      // Shown as soon as the plugin's push carries it; until then the page stays on what it showed.
      layerId = id;
      RemoteKeybinds.setLayer(id);
    }
  });
};

document.getElementById('kb-layer-rename').onclick = function () {
  var layer = activeLayer(); if (!layer) return;
  openDlg({
    title: 'RENAME ' + layer.name.toUpperCase(), input: { value: layer.name }, ok: 'SAVE',
    validate: validLayerName(layer.id),
    onOk: function (name) { sendConfigCommand('keylayer.rename', { group: layer.id, wname: name }).catch(function () {}); }
  });
};

document.getElementById('kb-layer-delete').onclick = function () {
  var layer = activeLayer(); if (!layer) return;
  openDlg({
    title: 'DELETE ' + layer.name.toUpperCase() + '?',
    lines: ['Every device using it goes back to the game PC keys.'], ok: 'DELETE',
    onOk: function () {
      sendConfigCommand('keylayer.delete', { group: layer.id }).catch(function () {});
      selectLayer('');
    }
  });
};

// A key change for a bind in the shown layer: the page checks a clash itself (the plugin's
// keep/replace prompt covers the game PC's binds only), then sends keylayer.set-key.
function setLayerKey(id, key) {
  var layer = activeLayer();
  var others = key ? binds.filter(function (b) { return b.id !== id && b.key === key; }) : [];
  if (others.length) {
    var b = binds.find(function (x) { return x.id === id; });
    showConflict({ local: true, bind: id, label: b ? b.label : id, kind: 'key', key: key,
                   with: others.map(function (o) { return o.label; }), ids: others.map(function (o) { return o.id; }) });
    render();
    return;
  }
  sendConfigCommand('keylayer.set-key', { group: layer.id, bind: id, key: key }).catch(function () {});
  binds.forEach(function (x) { if (x.id === id) x.key = key; });   // optimistic, like the game PC path
  render();
}

// ── Device profiles (docs/keybind-device-profiles.md) ────────────────────────────────────────
// Joystick binds are kept per controller. Every connected one's are live at once, so there is nothing
// to switch: the picker only narrows the joystick column to one profile, which is also how an unplugged
// controller's binds are viewed. The J number is the profile's place in this list.
var devEl = document.getElementById('kb-dev');
var devPick = document.getElementById('kb-dev-pick');
var DISMISSED_STORAGE = 'noxmfd.keybinds.dismissedDevices';   // new-device notices closed in this browser

function activeDevice() { return devices.filter(function (d) { return d.id === deviceId; })[0] || null; }
function deviceLabel(d) { return 'J' + (devices.indexOf(d) + 1) + ' · ' + d.name.toUpperCase(); }

function readDismissed() {
  try { return JSON.parse(localStorage.getItem(DISMISSED_STORAGE)) || []; } catch (e) { return []; }
}

function renderDevices() {
  var dev = activeDevice();
  devEl.hidden = !devices.length;
  fillSelect(devPick, [{ value: '', text: 'ALL CONNECTED' }].concat(devices.map(function (d) {
    return { value: d.id, text: deviceLabel(d) + (d.on ? '' : ' (NOT CONNECTED)') };
  })));
  devPick.value = deviceId;
  devEl.classList.toggle('on', !!dev);
  ['rename', 'export', 'delete'].forEach(function (a) { document.getElementById('kb-dev-' + a).hidden = !dev; });
  document.getElementById('kb-dev-assign').hidden = !dev || !assignTargets(dev).length;

  var notesEl = document.getElementById('kb-dev-notes');
  notesEl.textContent = '';
  var asked = {};
  devices.forEach(function (d) {
    if (!d.asks) return;
    asked[d.asks.key] = true;
    notesEl.appendChild(deviceNote('ask', d.name.toUpperCase() + "'S BINDS ARE RUNNING ON " + d.asks.name.toUpperCase() + '. Is that the same device?', [
      ['KEEP', function () { assign(d.id, d.asks.key, false); }],
      ['NOT THIS DEVICE', function () { sendConfigCommand('deviceprofile.release', { group: d.id }).catch(function () {}); }]
    ]));
  });
  if (!devices.length) return;   // nothing to copy from: the first bind creates the first profile
  var dismissed = readDismissed();
  newDevices.forEach(function (n) {
    if (asked[n.key] || dismissed.indexOf(n.key) >= 0) return;
    notesEl.appendChild(deviceNote('', 'NEW DEVICE: ' + n.name.toUpperCase() + '. It has no binds yet.', [
      ['USE BINDS FROM…', function () {
        assignDlg('BINDS FOR ' + n.name.toUpperCase(), devices.map(function (d) { return { value: d.id, text: deviceLabel(d), id: d.id, key: n.key }; }));
      }],
      ['DISMISS', function () {
        try { localStorage.setItem(DISMISSED_STORAGE, JSON.stringify(readDismissed().concat(n.key))); } catch (e) {}
        renderDevices();
      }]
    ]));
  });
}

function deviceNote(cls, text, actions) {
  var note = document.createElement('div');
  note.className = 'kb-dev-note ' + cls;
  note.appendChild(textEl('span', '', text));
  actions.forEach(function (a) {
    var b = textEl('button', 'kb-find-press kb-io', a[0]);
    b.onclick = a[1];
    note.appendChild(b);
  });
  return note;
}

// The connected devices a profile isn't already on.
function assignTargets(dev) {
  var out = newDevices.slice();
  devices.forEach(function (d) { if (d !== dev && d.key) out.push({ key: d.key, name: d.name }); });
  return out;
}

function assign(id, key, copy) {
  sendConfigCommand('deviceprofile.assign', { group: id, text: key, on: copy }).catch(function () {});
}

// choices: [{value, text, id: profile, key: connected device}], one of which the player picks.
function assignDlg(title, choices) {
  function chosen(value) { return choices.filter(function (c) { return c.value === value; })[0]; }
  openDlg({
    title: title, select: choices, ok: 'COPY', alt: 'SAME DEVICE',
    lines: ['COPY: another controller gets the same binds, and each keeps its own from then on.',
            'SAME DEVICE: it is the same controller under a new ID, so its binds move over.',
            'Functions the device already has bound stay as they are.'],
    validate: function (value, same) {
      var c = chosen(value);
      return same && devices.some(function (d) { return d.id === c.id && d.key; }) ? 'THAT CONTROLLER IS CONNECTED TOO. USE COPY.' : '';
    },
    onOk: function (value, same) { var c = chosen(value); assign(c.id, c.key, !same); }
  });
}

function selectDevice(id) {
  deviceId = id || '';
  deriveBinds();
  render();
}

devPick.onchange = function () { selectDevice(devPick.value); };

document.getElementById('kb-dev-rename').onclick = function () {
  var dev = activeDevice(); if (!dev) return;
  openDlg({
    title: 'RENAME ' + dev.name.toUpperCase(), input: { value: dev.name }, ok: 'SAVE',
    lines: dev.device ? ['Device: ' + dev.device] : [],
    validate: function (name) {
      if (!name) return 'ENTER A NAME';
      return devices.some(function (d) { return d !== dev && d.name.toUpperCase() === name.toUpperCase(); }) ? 'NAME IN USE' : '';
    },
    onOk: function (name) { sendConfigCommand('deviceprofile.rename', { group: dev.id, wname: name }).catch(function () {}); }
  });
};

document.getElementById('kb-dev-assign').onclick = function () {
  var dev = activeDevice(); if (!dev) return;
  assignDlg('USE ' + dev.name.toUpperCase() + ' ON', assignTargets(dev).map(function (t) {
    return { value: t.key, text: t.name.toUpperCase(), id: dev.id, key: t.key };
  }));
};

document.getElementById('kb-dev-export').onclick = function () {
  var dev = activeDevice(); if (!dev) return;
  exportChanged(dev.name, function (text) { return KeybindsFile.onlyProfile(text, dev.name); });
};

document.getElementById('kb-dev-delete').onclick = function () {
  var dev = activeDevice(); if (!dev) return;
  openDlg({
    title: 'DELETE ' + dev.name.toUpperCase() + '?', ok: 'DELETE',
    lines: ["This device's joystick binds are lost. EXPORT saves them to a file first.", 'Keyboard keys and other devices stay as they are.'],
    onOk: function () {
      sendConfigCommand('deviceprofile.delete', { group: dev.id }).catch(function () {});
      selectDevice('');
    }
  });
};

// ── Keyboard capture (browser-side) ──────────────────────────────────────────────────────────
function keyCellClick(id) {
  if (capturing) sendConfigCommand('keybind.cancel-joy', {}).catch(function () {});
  kbCapture = kbCapture === id ? null : id;
  kbPending = null;
  render();
}

// Keyup too: holding only modifiers keeps listening (the cell shows "ALT+…"), and releasing a
// modifier before any other key binds that modifier on its own (KeybindsKeymap.captureStep).
function onCaptureKey(e) {
  if (!kbCapture) return;
  e.preventDefault();   // also keeps a lone Alt from focusing the browser's menu bar
  var cancel = e.type === 'keydown' && e.code === 'Escape';
  var step = cancel ? null : KeybindsKeymap.captureStep(e);
  if (!cancel && !step) return;
  if (step && 'pending' in step) { kbPending = step.pending; render(); return; }
  var id = kbCapture;
  if (id === SEARCH_ID) {
    stopPressSearch();
    if (cancel || !step.key) render();   // Esc, or a key the page can't name
    else {
      var pressed = step.key;
      setPressSearch(displayName(pressed), KeybindsGroups.usesKey(pressed));
    }
    return;
  }
  kbCapture = null;
  kbPending = null;
  if (cancel) { render(); return; }
  var key = step.key;
  if (!key) { flashRejected(id); return; }   // unmappable (media keys, ...)
  if (inLayer(id)) { setLayerKey(id, key); return; }
  sendConfigCommand('keybind.set-key', { bind: id, key: key, on: true }).catch(function () {});
  lastSetKind[id] = 'key';
  // Optimistic: the follow-up snapshot reconciles server truth. A key another bind already uses is
  // left unassigned until the plugin has accepted or asked about it.
  if (!KeybindsGroups.keyClash(binds, id, key)) binds.forEach(function (b) { if (b.id === id) b.key = key; });
  render();
}
document.addEventListener('keydown', onCaptureKey);
document.addEventListener('keyup', onCaptureKey);

// brief red flash on the keyboard cell of a bind whose captured key can't be mapped. Looks the row
// up by id (row.dataset.bindId, set in buildRow) rather than a positional index. Also names the
// bind already using a refused key/button (text = 'USED BY …'); kind picks which of the row's two
// cells shows it.
function flashRejected(id, text, kind) {
  render();
  var row = document.querySelector('.kb-row[data-bind-id="' + id + '"]');
  if (!row) return;
  var val = row.querySelector(kind === 'joy' ? '.kb-cells .kb-val' : '.kb-val');
  val.classList.add('rejected');
  val.textContent = text || 'UNSUPPORTED';
  setTimeout(render, text ? 1800 : 900);
}

// ── Joystick capture (plugin-side) ───────────────────────────────────────────────────────────
// Shows every connected device again: the button can come from any of them.
function joyCellClick(id) {
  kbCapture = null;
  deviceId = '';
  deriveBinds();
  var already = capturing === id && capturingKind === 'joy';
  sendConfigCommand(already ? 'keybind.cancel-joy' : 'keybind.arm-joy', { bind: id, on: true }).catch(function () {});
  lastSetKind[id] = 'joy';
  capturing = already ? null : id;             // optimistic; the poll is the truth
  capturingKind = already ? null : 'joy';
  render();
  updateCaptureFallback();
}

// ── Axis capture (plugin-side, docs/map-cursor.md) ───────────────────────────────────────────
function axisCellClick(id) {
  kbCapture = null;
  deviceId = '';
  deriveBinds();
  var already = capturing === id && capturingKind === 'axis';
  sendConfigCommand(already ? 'keybind.cancel-axis' : 'keybind.arm-axis', { bind: id }).catch(function () {});
  capturing = already ? null : id;
  capturingKind = already ? null : 'axis';
  render();
  updateCaptureFallback();
}

// ── Server state ─────────────────────────────────────────────────────────────────────────────
function applyConfig(cfg) {
    panelEl.classList.remove('unavailable');
    // A joystick press for "find by key press" arrives while the search is listening (kbCapture set),
    // so it is read before the early return below.
    var lp = cfg.lastPress;
    if (!(conflict && conflict.local)) showConflict(cfg.conflict);
    if (lp) {
      if (pressSeq !== null && lp.seq !== pressSeq && kbCapture === SEARCH_ID) {
        stopPressSearch();
        deviceId = '';   // the plugin names what fires now, which one device's view could hide
        deriveBinds();
        setPressSearch(lp.label, function (b) { return lp.binds.indexOf(b.id) >= 0; });
      }
      pressSeq = lp.seq;
    }
    // never clobber an in-progress keyboard capture cell with a re-render; deliberately do NOT
    // record lastJson here, so the first poll after capture ends re-renders whatever changed
    if (kbCapture) return;
    var json = JSON.stringify(cfg);
    if (json === lastJson) return;
    lastJson  = json;
    serverBinds = cfg.binds || [];
    layers    = cfg.layers || [];
    layerId   = RemoteKeybinds.readLayer();
    devices   = cfg.devices || [];
    newDevices = cfg.newDevices || [];
    if (!activeDevice()) deviceId = '';
    deriveBinds();
    notes     = cfg.notes || {};
    capturing = cfg.capturing || null;
    capturingKind = cfg.capturingKind || null;
    bgInput = !!cfg.bgInput;
    remoteKeybinds = readRemoteKeybinds();
    remoteKeybindsSamePc = !!cfg.remoteKeybindsSamePc;
    radarOnOnStart      = cfg.radarOnOnStart      !== false;
    engineOnOnStart     = cfg.engineOnOnStart     !== false;
    masterArmsOnOnStart = cfg.masterArmsOnOnStart !== false;
    powerOnOnStart      = cfg.powerOnOnStart      !== false;
    hudFiltersOnCombatMode = !!cfg.hudFiltersOnCombatMode;   // defaults OFF, not ON like the four above
    battleDamage = !!cfg.battleDamage;                        // defaults OFF too
    render();
    updateCaptureFallback();
    var r = cfg.rejected;
    if (r && rejectSeq !== null && r.seq !== rejectSeq && lastSetKind[r.bind])
      flashRejected(r.bind, 'USED BY ' + r.by.toUpperCase(), lastSetKind[r.bind]);
    if (r) rejectSeq = r.seq;
}

// The page's own remote listener takes the fetched config too: opened standalone, no shell push
// reaches it, so it would keep listening with the keyboard layer set it loaded with.
function refresh() {
  return fetch('/keybinds-config', { cache: 'no-store' }).then(function (r) { return r.json(); })
    .then(function (cfg) { RemoteKeybinds.applyConfig(cfg); applyConfig(cfg); })
    .catch(function () { panelEl.classList.add('unavailable'); });
}

// Embedded pages normally receive capture completion over SSE. A short-lived poll exists only
// while joystick/axis capture is armed so standalone KEY previews retain the same feedback path.
function updateCaptureFallback() {
  if (capturing && capturePollTimer == null) capturePollTimer = setInterval(refresh, 600);
  else if (!capturing && capturePollTimer != null) {
    clearInterval(capturePollTimer);
    capturePollTimer = null;
  }
}

window.addEventListener('message', function (e) {
  var m = e.data;
  if (m && m.mfd === true && m.type === 'keybinds-config-push') applyConfig(m.data || {});
});

remoteKeybinds = readRemoteKeybinds();
render();   // settings tiles at their defaults until the first fetch resolves
if (window.parent === window) refresh();
else window.parent.postMessage({ mfd: true, type: 'keybinds-config-request' }, '*');
