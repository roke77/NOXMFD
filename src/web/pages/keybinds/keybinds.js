// Extended-keybinds page. Renders the plugin's bind registry (/keybinds-config) as one grouped table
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
var binds     = [];      // what the page shows: the shown input layer's values
var layers    = [];      // input layers, from the same payload: [{id, name, keys, joy, axis}]
var gameLayer = '';      // the id of the layer the game uses (serverBinds holds its values)
var devices   = [];      // every controller the mod knows, from the same payload; a place here is a column
var newDevices = [];     // connected controllers with no binds yet: [{key, name}]
var cols      = [];      // the device columns shown (KeybindsGroups.columns)
var notes     = {};      // per-section shared-behaviour note, keyed by the server's section title
var capturing = null;    // plugin-side joy/axis capture: bind id or null (server state, mirrored)
var capturingKind = null; // 'joy' | 'axis' | null — which capture `capturing` refers to
var capturingDevice = '';  // the column id that capture listens to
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
var lastSetKind = {};    // bind id → 'key' or a column id: which cell the last assignment came from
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

// A bind edit names the input layer it belongs to, which on a remote browser isn't the game's.
function sendEdit(cmd, args) {
  var layer = shownLayer();
  return sendConfigCommand(cmd, Object.assign({ layer: layer ? layer.id : '' }, args));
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
    set: function (v) { remoteKeybinds = v; writeRemoteKeybinds(v); deriveBinds(); render(); } },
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

// ── Render ───────────────────────────────────────────────────────────────────────────────────
function keyCell(bind) {
  var wrap = document.createElement('div');
  wrap.className = 'kb-cell';
  if (bind.key) wrap.dataset.src = 'key:' + bind.key;

  var val = document.createElement('button');
  val.className = 'kb-val';
  if (kbCapture === bind.id) { val.textContent = kbPending || 'PRESS A KEY…'; val.className += ' capturing'; }
  else if (!bind.key)        { val.textContent = '—'; val.className += ' unbound'; }
  else val.textContent = displayName(bind.key);
  val.onclick = function () { keyCellClick(bind.id); };

  wrap.appendChild(val);
  wrap.appendChild(clearButton(!!bind.key, function () {
    if (kbCapture === bind.id) kbCapture = null;
    sendEdit('keybind.set-key', { bind: bind.id, key: '' }).catch(function () {});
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

// One device's cell: its button, or axis with an invert toggle on an axis-only row (docs/map-cursor.md
// — Cursor Horizontal/Vertical/Zoom). Clicking it listens to that device only.
function deviceCell(bind, col) {
  var kind = bind.joy ? 'joy' : 'axis';
  var src = col.n < 0 ? null : KeybindsGroups.sourceOn(bind, col.n);
  var listening = capturing === bind.id && capturingDevice === col.id;
  var wrap = document.createElement('div');
  wrap.className = 'kb-cell' + (col.on ? '' : ' off');
  wrap.dataset.col = col.id;
  if (src && kind === 'joy') wrap.dataset.src = col.id + ':B' + src.b;

  var val = document.createElement('button');
  val.className = 'kb-val';
  if (listening) { val.textContent = kind === 'joy' ? 'PRESS…' : 'MOVE AXIS…'; val.className += ' capturing'; }
  else if (!src) { val.textContent = '—'; val.className += ' unbound'; }
  else val.textContent = kind === 'joy' ? 'B' + src.b : 'A' + src.a;
  val.title = col.name + (col.on ? '' : ' · not connected');
  val.onclick = function () { deviceCellClick(bind.id, kind, col); };
  wrap.appendChild(val);

  if (kind === 'axis' && src) {
    var invert = document.createElement('button');
    invert.className = 'kb-invert' + (src.inv ? ' on' : '');
    invert.textContent = 'INV';
    invert.title = 'flip axis polarity';
    invert.setAttribute('aria-pressed', src.inv ? 'true' : 'false');
    invert.onclick = function () {
      src.inv = !src.inv;   // optimistic, like the clear below
      sendEdit('keybind.set-axis-invert', { bind: bind.id, group: col.id, on: src.inv }).catch(function () {});
      render();
    };
    wrap.appendChild(invert);
  }
  wrap.appendChild(clearButton(!!src, function () {
    if (!src) return;
    sendEdit('keybind.clear-' + kind, { bind: bind.id, group: col.id }).catch(function () {});
    bind[kind] = bind[kind].filter(function (o) { return o !== src; });   // optimistic
    render();
  }));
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
  row.appendChild(b.key === undefined ? textEl('span', 'kb-na', 'AXIS ONLY') : keyCell(b));
  // SAVE/LOAD LAYOUT are browser-side only, so they take no device button.
  if (b.joy || b.axis) cols.forEach(function (c) { row.appendChild(deviceCell(b, c)); });
  else if (cols.length) row.appendChild(textEl('span', 'kb-na', 'KEYBOARD ONLY'));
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

// One for all the groups: it stays at the top while they scroll under it.
function tableHead() {
  var head = document.createElement('div');
  head.className = 'kb-head';
  head.appendChild(textEl('span', 'kb-fn', 'FUNCTION'));
  head.appendChild(textEl('span', 'kb-col-key', 'KEYBOARD'));
  cols.forEach(function (c) { head.appendChild(deviceHead(c)); });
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
  renderDeviceNotes();
  closeMenu();
  mainEl.style.setProperty('--kb-devs', cols.length);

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
  if (shown) rowsEl.prepend(tableHead());
  document.getElementById('kb-none').classList.toggle('shown', !!query && !shown);
  paintPressed();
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

document.getElementById('kb-find-clear').onclick = function () {
  findEl.value = query = '';
  exactBinding = null;
  render();
  findEl.focus();
};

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
  sendEdit('keybind.arm-joy', { bind: SEARCH_ID }).catch(function () {});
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
// One prompt for IMPORT, the input layers and the devices. opts: title, lines (text rows),
// input ({value, placeholder}) or none, select ([{value, text}]) or none, ok (button text; none =
// nothing to confirm, CANCEL only), alt (a second confirming button) or none, validate(text) → error
// text or '', onOk(text). With a select, validate and onOk get its value instead of the typed text,
// and true as second argument when `alt` was pressed. loses = it deletes binds, so the prompt starts
// on CANCEL: a stray Enter or Space changes nothing.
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
  dlgAlt.className = 'preset-kp-btn ' + (opts.loses ? 'replace' : 'keep');
  dlgOk.hidden = !opts.ok;
  dlgOk.textContent = opts.ok || '';
  dlgEl.hidden = false;
  if (opts.input) { dlgInput.focus(); dlgInput.select(); }
  else if (opts.select) dlgSelect.focus();
  else (opts.ok && !opts.loses ? dlgOk : document.getElementById('kb-dlg-cancel')).focus();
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

// ── Input layers ─────────────────────────────────────────────────────────────────────────────
// A layer is a whole set of binds: the keyboard's and every device's. The picker chooses the one the
// game uses, and that is the one the page shows and edits. A browser with REMOTE KEYBINDS on picks its
// own instead, for the keys it sends, and leaves the game's alone.
var MAX_LAYERS = 8;   // InputLayerStore.MaxLayers
var layerPick = document.getElementById('kb-layer-pick');

function shownLayer() {
  return (remoteKeybinds && RemoteKeybinds.findLayer(layers, RemoteKeybinds.readLayer())) || RemoteKeybinds.findLayer(layers, gameLayer);
}
function deriveBinds() {
  var layer = shownLayer();
  binds = KeybindsGroups.layerView(serverBinds, layer && layer.id !== gameLayer ? layer : null);
  cols = KeybindsGroups.columns(binds, devices, newDevices);
}

function renderLayer() {
  var layer = shownLayer();
  fillSelect(layerPick, layers.map(function (l) { return { value: l.id, text: l.name.toUpperCase() }; }));
  layerPick.value = layer ? layer.id : '';
  document.getElementById('kb-layer-delete').disabled = layers.length < 2;
  document.getElementById('kb-layer-note').hidden = !remoteKeybinds;
}

function selectLayer(id) {
  kbCapture = null;
  if (!remoteKeybinds) return sendConfigCommand('inputlayer.select', { group: id }).then(refresh, function () {});
  RemoteKeybinds.setLayer(id);
  deriveBinds();
  render();
  return Promise.resolve();
}
layerPick.onchange = function () { selectLayer(layerPick.value); };

// `list` is the layers or the devices.
function nameProblem(list, name, exceptId) {
  if (!name) return 'ENTER A NAME';
  return list.some(function (o) { return o.id !== exceptId && o.name.toUpperCase() === name.toUpperCase(); }) ? 'NAME IN USE' : '';
}
function newLayerProblem(name) { return layers.length >= MAX_LAYERS ? MAX_LAYERS + ' LAYERS IS THE LIMIT' : nameProblem(layers, name); }

// Makes a layer, a copy of `from` or empty, and resolves to its id. The browser picks the id because
// POST /command returns nothing.
function createLayer(name, from) {
  var id = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return sendConfigCommand('inputlayer.create', { group: id, wname: name, text: from }).then(function () { return id; });
}

document.getElementById('kb-layer-new').onclick = function () {
  var shown = shownLayer(); if (!shown) return;
  openDlg({
    title: 'NEW INPUT LAYER', input: { placeholder: 'LAYER NAME' }, ok: 'COPY ' + shown.name.toUpperCase(), alt: 'START EMPTY',
    lines: ['A layer holds the keyboard keys and the binds of every device.'],
    validate: newLayerProblem,
    onOk: function (name, empty) { createLayer(name, empty ? '' : shown.id).then(selectLayer).catch(function () {}); }
  });
};

document.getElementById('kb-layer-rename').onclick = function () {
  var layer = shownLayer(); if (!layer) return;
  openDlg({
    title: 'RENAME ' + layer.name.toUpperCase(), input: { value: layer.name }, ok: 'SAVE',
    validate: function (name) { return nameProblem(layers, name, layer.id); },
    onOk: function (name) { sendConfigCommand('inputlayer.rename', { group: layer.id, wname: name }).then(refresh, function () {}); }
  });
};

document.getElementById('kb-layer-delete').onclick = function () {
  var layer = shownLayer(); if (!layer) return;
  openDlg({
    title: 'DELETE ' + layer.name.toUpperCase() + '?', ok: 'DELETE', loses: true,
    lines: ['Its binds for the keyboard and every device are lost. EXPORT saves them to a file first.', 'Other layers stay as they are.'],
    onOk: function () { sendConfigCommand('inputlayer.delete', { group: layer.id }).then(refresh, function () {}); }
  });
};

// ── Export / import ──────────────────────────────────────────────────────────────────────────
// EXPORT saves the layer shown. IMPORT reads the picked file here and checks it first
// (KeybindsFile.check), then loads it as a new layer or over the one shown.
document.getElementById('kb-export').onclick = function () {
  var layer = shownLayer(); if (!layer) return;
  var a = document.createElement('a');
  a.href = '/keybinds-export?layer=' + encodeURIComponent(layer.id);
  a.download = 'noxmfd-input-layer-' + (layer.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export') + '.json';
  a.click();
};

var importFile = document.getElementById('kb-import-file');
document.getElementById('kb-import').onclick = function () { importFile.value = ''; importFile.click(); };
importFile.onchange = function () {
  var f = importFile.files && importFile.files[0];
  if (f) f.text().then(showImport, function () { showImport(''); });
};

// One command after the other: the layer has to exist before its binds arrive.
function loadInto(id, r) {
  return r.profiles.reduce(function (p, t) {
    return p.then(function () { return sendConfigCommand('inputdevice.import', { layer: id, text: t }); });
  }, r.known ? sendConfigCommand('keybind.import', { layer: id, text: r.text }) : Promise.resolve());
}

function showImport(text) {
  var r = KeybindsFile.check(text, serverBinds.map(function (b) { return b.id; }));
  var shown = shownLayer(); if (!shown) return;
  if (r.error) { openDlg({ title: 'IMPORT INPUT LAYER', lines: [r.error] }); return; }
  openDlg({
    title: 'IMPORT INPUT LAYER', input: { value: r.layer, placeholder: 'LAYER NAME' },
    ok: 'NEW LAYER', alt: 'REPLACE ' + shown.name.toUpperCase(),
    lines: ['Keyboard' + (r.names.length ? ', ' + r.names.join(', ') : '') + '.',
            'NEW LAYER keeps everything you have. REPLACE puts these binds over ' + shown.name.toUpperCase() + "'s."]
      .concat(r.unknown ? [r.unknown + ' entr' + (r.unknown === 1 ? 'y' : 'ies') + " this version doesn't have will be skipped."] : []),
    validate: function (name, replace) { return replace ? '' : newLayerProblem(name); },
    onOk: function (name, replace) {
      (replace ? loadInto(shown.id, r).then(refresh)
        : createLayer(name, '').then(function (id) { return loadInto(id, r).then(function () { return selectLayer(id); }); })).catch(function () {});
    }
  });
}

// ── Devices ──────────────────────────────────────────────────────────────────────────────────
// Each controller is a column, connected or not, and the same one in every layer.
var menuEl = document.getElementById('kb-menu');

function deviceHead(col) {
  var b = document.createElement('button');
  b.className = 'kb-dev' + (col.isNew ? ' new' : col.on ? '' : ' off');
  b.title = col.device && col.device !== col.name ? col.name + ' (' + col.device + ')' : col.name;
  var top = textEl('span', 'kb-dev-top', col.isNew ? 'NEW' : col.n ? 'J' + col.n + (col.on ? '' : ' · UNPLUGGED') : 'ALL');
  if (!col.isNew && !col.n) b.disabled = true;   // ANY DEVICE is no controller: nothing to rename or reset
  else top.appendChild(textEl('span', 'more', '⋯'));
  b.appendChild(top);
  b.appendChild(textEl('span', 'kb-dev-name', col.name.toUpperCase()));
  b.setAttribute('aria-haspopup', 'menu');
  b.onclick = function (e) { e.stopPropagation(); openMenu(b, col.device || col.name, deviceActions(col)); };
  var cell = document.createElement('div');
  cell.appendChild(b);
  return cell;
}

function closeMenu() {
  menuEl.hidden = true;
  var open = document.querySelector('[aria-haspopup="menu"][aria-expanded="true"]');
  if (open) open.removeAttribute('aria-expanded');
}
document.addEventListener('click', closeMenu);
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
mainEl.addEventListener('scroll', closeMenu);
window.addEventListener('resize', closeMenu);

// items: [text, action, class or none].
function openMenu(head, title, items) {
  var again = head.getAttribute('aria-expanded') === 'true';
  closeMenu();
  if (again) return;
  menuEl.textContent = '';
  menuEl.appendChild(textEl('span', '', title.toUpperCase()));
  items.forEach(function (it) {
    var b = textEl('button', it[2] || '', it[0]);
    b.setAttribute('role', 'menuitem');
    b.onclick = it[1];
    menuEl.appendChild(b);
  });
  menuEl.hidden = false;
  var r = head.getBoundingClientRect();
  menuEl.style.top = r.bottom + 2 + 'px';
  menuEl.style.left = Math.max(4, Math.min(r.left, window.innerWidth - menuEl.offsetWidth - 4)) + 'px';
  head.setAttribute('aria-expanded', 'true');
  var first = menuEl.querySelector('button');
  if (first) first.focus();
}

function deviceActions(col) {
  // The connected controller this column is, none when it is unplugged or runs on an unrecognized one.
  var target = col.isNew ? col.id : (devices.filter(function (d) { return d.id === col.id; })[0] || {}).key;
  var items = [];
  if (!col.isNew) items.push(['RENAME', function () { renameDevice(col); }]);
  if (target && devices.some(function (d) { return d.id !== col.id; })) items.push(['USE BINDS FROM…', function () { useBindsFrom(col, target); }]);
  items.push(['HIDE', function () { hideDevice(col.id, true); }]);
  if (!col.isNew) items.push(['RESET…', function () { resetDevice(col); }]);
  return items;
}

// Only the column goes: the binds stay and keep working.
function hideDevice(id, hide) {
  sendConfigCommand('inputdevice.hide', { group: id, on: hide }).then(refresh, function () {});
}

var hiddenBtn = document.getElementById('kb-hidden');
hiddenBtn.onclick = function (e) {
  e.stopPropagation();
  openMenu(hiddenBtn, 'Show again', devices.filter(function (d) { return d.hidden; }).map(function (d) {
    return [d.name.toUpperCase() + (d.on ? '' : ' · UNPLUGGED'), function () { hideDevice(d.id, false); }, 'dev' + (d.on ? '' : ' off')];
  }));
};

function renameDevice(col) {
  openDlg({
    title: 'RENAME ' + col.name.toUpperCase(), input: { value: col.name }, ok: 'SAVE',
    lines: ['Device: ' + col.device],
    validate: function (name) { return nameProblem(devices, name, col.id); },
    onOk: function (name) { sendConfigCommand('inputdevice.rename', { group: col.id, wname: name }).then(refresh, function () {}); }
  });
}

function useBindsFrom(col, target) {
  openDlg({
    title: 'BINDS FOR ' + col.name.toUpperCase(), ok: 'COPY', alt: 'SAME DEVICE',
    select: devices.filter(function (d) { return d.id !== col.id; }).map(function (d) { return { value: d.id, text: d.name.toUpperCase() }; }),
    lines: ['COPY: gets the same binds in this layer, and each device keeps its own from then on.',
            'SAME DEVICE: it is the same controller under a new ID, so its binds in every layer move over.',
            'Functions this device already has bound stay as they are.'],
    validate: function (id, same) {
      return same && devices.some(function (d) { return d.id === id && d.key; }) ? 'THAT CONTROLLER IS CONNECTED TOO. USE COPY.' : '';
    },
    onOk: function (id, same) { assign(id, target, !same); }
  });
}

function resetDevice(col) {
  var shown = shownLayer(); if (!shown) return;
  var one = layers.length < 2;
  openDlg({
    title: 'RESET ' + col.name.toUpperCase() + '?', ok: one ? 'RESET' : 'THIS LAYER', alt: one ? '' : 'EVERY LAYER', loses: true,
    lines: ['This deletes all its binds' + (one ? '' : ', in ' + shown.name.toUpperCase() + ' only or in every layer') + '. EXPORT saves a layer to a file first.',
            'To swap devices, just unplug it: its binds stay and work again when it is back.'],
    onOk: function (_, every) { sendConfigCommand('inputdevice.reset', { layer: shown.id, group: col.id, on: one || every }).then(refresh, function () {}); }
  });
}

function assign(id, key, copy) {
  sendEdit('inputdevice.assign', { group: id, text: key, on: copy }).then(refresh, function () {});
}

function renderDeviceNotes() {
  var notesEl = document.getElementById('kb-dev-notes');
  notesEl.textContent = '';
  var hidden = devices.filter(function (d) { return d.hidden; }).length;
  hiddenBtn.hidden = !hidden;
  hiddenBtn.textContent = 'HIDDEN (' + hidden + ')';
  if (!cols.length && !hidden) notesEl.appendChild(deviceNote('', 'CONNECT A JOYSTICK, THROTTLE OR GAMEPAD TO GIVE IT A COLUMN.', []));
  if (deaf && cols.some(function (c) { return c.on; }))
    notesEl.appendChild(deviceNote('', 'WITH UNFOCUSED INPUT OFF, JOYSTICK BUTTONS LIGHT UP HERE ONLY WHILE THE GAME HAS FOCUS.', []));
  devices.forEach(function (d) {
    if (!d.asks) return;
    notesEl.appendChild(deviceNote('ask', d.name.toUpperCase() + "'S BINDS ARE RUNNING ON " + d.asks.name.toUpperCase() + '. Is that the same device?', [
      ['KEEP', function () { assign(d.id, d.asks.key, false); }],
      ['NOT THIS DEVICE', function () { sendConfigCommand('inputdevice.release', { group: d.id }).then(refresh, function () {}); }]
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

// ── Pressed highlight ────────────────────────────────────────────────────────────────────────
// The cell of a key or joystick button is amber while it is down. Keys come from this browser while it
// has focus. The plugin reports the joystick buttons, and the keys while the game has focus
// (PressedInputs.cs). Both name a press the way a cell's data-src does.
var PRESSED_MS = 100;
var keysDown = {};        // e.code → source
var gameDown = null;      // the plugin's sources, null until it has answered
var deaf = false;         // joystick input doesn't reach the game now

function paintPressed() {
  var on = (gameDown || []).concat(Object.keys(keysDown).map(function (c) { return keysDown[c]; }));
  cellsOf(null).forEach(function (c) { c.classList.toggle('pressed', on.indexOf(c.dataset.src) >= 0); });
}

function cellsOf(sources) {
  return [].filter.call(rowsEl.querySelectorAll('.kb-cell[data-src]'), function (c) { return !sources || sources.indexOf(c.dataset.src) >= 0; });
}

// Brings a new press's cell into view, unless one of its cells is or something else is going on.
function showPress(sources) {
  paintPressed();
  if (kbCapture || capturing || conflict || !dlgEl.hidden || !menuEl.hidden || document.activeElement === findEl) return;
  var moves = cellsOf(sources).map(outOfView);
  if (moves.length && moves.every(function (m) { return m.x || m.y; })) mainEl.scrollBy(moves[0].x, moves[0].y);
}

// How far to scroll to see a cell: to the middle of the column, and clear of the frozen columns.
function outOfView(cell) {
  var main = mainEl.getBoundingClientRect(), r = cell.getBoundingClientRect();
  var bottom = main.top + mainEl.clientHeight, right = main.left + mainEl.clientWidth, left = main.left;
  var frozen = function (el) { return getComputedStyle(el).position === 'sticky'; };
  [].forEach.call(cell.parentNode.children, function (el) { if (frozen(el)) left = Math.max(left, el.getBoundingClientRect().right); });
  var seen = r.top >= rowsEl.firstChild.getBoundingClientRect().bottom && r.bottom <= bottom;
  return {
    x: frozen(cell) ? 0 : r.left < left ? r.left - left : Math.max(0, r.right - right),
    y: seen ? 0 : r.top - (main.top + bottom) / 2
  };
}

function onPressKey(e) {
  if (e.type === 'keyup') { delete keysDown[e.code]; paintPressed(); return; }
  if (kbCapture || (e.target.closest && e.target.closest('input, select, textarea'))) return;
  // A chord's cell takes the press from the bare key's, as in game (KeybindsKeymap.eventKeys).
  var src = KeybindsKeymap.eventKeys(e).map(function (k) { return 'key:' + k; })
    .filter(function (s) { return cellsOf([s]).length; })[0];
  if (!src) return;
  // Space and the arrows would scroll the cell away. Tab, and a focused button's own keys, keep working.
  if (e.code !== 'Tab' && !(e.target.closest && e.target.closest('button, a'))) e.preventDefault();
  if (e.repeat) return;
  keysDown[e.code] = src;
  showPress([src]);
}

// In a shell the focus is often still on the shell's own document, so its keys count too.
[window].concat(window.parent !== window ? [window.parent] : []).forEach(function (w) {
  var clear = function () { keysDown = {}; paintPressed(); };
  w.document.addEventListener('keydown', onPressKey);
  w.document.addEventListener('keyup', onPressKey);
  w.addEventListener('blur', clear);
  window.addEventListener('pagehide', function () {
    w.document.removeEventListener('keydown', onPressKey);
    w.document.removeEventListener('keyup', onPressKey);
    w.removeEventListener('blur', clear);
  });
});

function askPressed() {
  // A shell can keep this page loaded but hidden; then it has no width.
  if (document.hidden || !mainEl.offsetWidth) { gameDown = null; setTimeout(askPressed, 500); return; }
  fetch('/keybinds-pressed', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (p) {
    var before = gameDown, isDeaf = !!p.deaf;
    gameDown = p.on || null;
    if (isDeaf !== deaf) { deaf = isDeaf; renderDeviceNotes(); }
    // What is already down in the first answer, such as a switch left on, is no new press.
    var fresh = before && gameDown ? gameDown.filter(function (s) { return before.indexOf(s) < 0; }) : [];
    if (fresh.length) showPress(fresh); else paintPressed();
  }).then(function () { setTimeout(askPressed, PRESSED_MS); }, function () {
    gameDown = null;
    paintPressed();
    setTimeout(askPressed, 2000);
  });
}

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
  sendEdit('keybind.set-key', { bind: id, key: key, on: true }).catch(function () {});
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
// bind already using a refused key/button (text = 'USED BY …'); kind is the column id of the cell that
// shows it, anything else means the keyboard cell.
function flashRejected(id, text, kind) {
  render();
  var row = document.querySelector('.kb-row[data-bind-id="' + id + '"]');
  if (!row) return;
  var cell = [].filter.call(row.querySelectorAll('.kb-cell'), function (c) { return c.dataset.col === kind; })[0];
  var val = (cell || row).querySelector('.kb-val');
  if (!val) return;
  val.classList.add('rejected');
  val.textContent = text || 'UNSUPPORTED';
  setTimeout(render, text ? 1800 : 900);
}

// ── Device capture (plugin-side) ─────────────────────────────────────────────────────────────
// Listens for a button, or an axis (docs/map-cursor.md), on the clicked column's device only.
function deviceCellClick(id, kind, col) {
  if (!col.on) { flashRejected(id, 'UNPLUGGED', col.id); return; }
  if (col.id === 'any') return;   // carried over from an old setup; it can be cleared, not set
  kbCapture = null;
  var already = capturing === id && capturingDevice === col.id;
  sendEdit((already ? 'keybind.cancel-' : 'keybind.arm-') + kind, { bind: id, group: col.id, on: true }).catch(function () {});
  lastSetKind[id] = col.id;
  capturing = already ? null : id;             // optimistic; the poll is the truth
  capturingKind = already ? null : kind;
  capturingDevice = already ? '' : col.id;
  render();
  updateCaptureFallback();
}

// ── Server state ─────────────────────────────────────────────────────────────────────────────
function applyConfig(cfg) {
    panelEl.classList.remove('unavailable');
    // A joystick press for "find by key press" arrives while the search is listening (kbCapture set),
    // so it is read before the early return below.
    var lp = cfg.lastPress;
    showConflict(cfg.conflict);
    if (lp) {
      if (pressSeq !== null && lp.seq !== pressSeq && kbCapture === SEARCH_ID) {
        stopPressSearch();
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
    gameLayer = cfg.layer || '';
    devices   = cfg.devices || [];
    newDevices = cfg.newDevices || [];
    remoteKeybinds = readRemoteKeybinds();
    deriveBinds();
    notes     = cfg.notes || {};
    capturing = cfg.capturing || null;
    capturingKind = cfg.capturingKind || null;
    capturingDevice = cfg.capturingDevice || '';
    bgInput = !!cfg.bgInput;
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
// reaches it, so it would keep listening with the input layer it loaded with.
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
askPressed();
if (window.parent === window) refresh();
else window.parent.postMessage({ mfd: true, type: 'keybinds-config-request' }, '*');
