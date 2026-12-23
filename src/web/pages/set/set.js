// Settings page (docs/settings-page.md): one lit tile per plain ON/OFF setting. See set.html's header
// for where the values come from.

var panelEl = document.getElementById('set-panel');
var cfg = {};              // last /keybinds-config payload; only its settings fields are read here
var resyncTimer = null;

// `key` is the setting's field in /keybinds-config and `cmd` the command that saves it.
var GROUPS = [
  { t: 'INPUT & DISPLAY', settings: [
    { label: 'UNFOCUSED INPUT', icon: 'stick', key: 'bgInput', cmd: 'keybind.set-bg-input', title: 'Input when game unfocused',
      desc: 'Keeps your HOTAS live while this browser has focus. ON on the game PC (an extra-monitor tablet counts), OFF on a tablet or phone running its own browser.' },
    // This browser's own (docs/remote-keybinds.md), so it has no field or command.
    { label: 'REMOTE KEYBINDS', icon: 'remote', remote: true, title: 'Listen for keybinds (remote)',
      desc: 'This browser sends your keybinds to the game. For a second device; enable on one browser only.',
      warn: 'This browser appears to be on the game PC. Enabling can double-fire inputs.' },
    { label: 'HUD BY MODE', icon: 'filter', key: 'hudFiltersOnCombatMode', cmd: 'keybind.set-hud-filters-on-combat-mode', title: 'Combat mode drives HUD filters',
      desc: 'A/A or A/G forces the HUD page preset; idle restores your own.' },
    { label: 'BATTLE DAMAGE', icon: 'damage', key: 'battleDamage', cmd: 'keybind.set-battle-damage',
      desc: 'A page goes offline when its system is destroyed: RDR and HSD with the radar, TGP with the targeting camera.' }
  ] },
  { t: 'ON AT SPAWN', note: 'Which systems start on in a new aircraft. Their ON/OFF binds are on KEY, under Systems.', settings: [
    { label: 'RADAR', icon: 'radar', key: 'radarOnOnStart', cmd: 'keybind.set-radar-on-start',
      desc: 'OFF: radar starts off, turn it on yourself.' },
    { label: 'ENGINE', icon: 'engine', key: 'engineOnOnStart', cmd: 'keybind.set-engine-on-start',
      desc: 'OFF: engine starts off, start it yourself.' },
    { label: 'MASTER ARM', icon: 'arm', key: 'masterArmsOnOnStart', cmd: 'keybind.set-master-arms-on-start',
      desc: 'OFF: guns, missiles and bombs blocked until you arm.' },
    { label: 'POWER', icon: 'power', key: 'powerOnOnStart', cmd: 'keybind.set-power-on-start',
      desc: 'OFF: no in-cockpit HUD until you power up.' }
  ] }
];

// Stroked 24x24 outlines, one path each.
var ICONS = {
  radar:  'M4 20a16 16 0 0 1 16-16M8.5 20A11.5 11.5 0 0 1 20 8.5M13 20a7 7 0 0 1 7-7M18.8 20a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
  engine: 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.6 1.4-4.2 2.6-5.4.4 1.9 1.4 2.9 2.4 3.4-.6-3 .1-5.6 0-8z',
  arm:    'M12 2v5M12 17v5M2 12h5M17 12h5M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0',
  power:  'M12 3v8M6.6 6.6a7.5 7.5 0 1 0 10.8 0',
  stick:  'M5 21h14M8 21v-3h8v3M12 18V9M9 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  remote: 'M8.5 9.5a5 5 0 0 0 0 7M15.5 9.5a5 5 0 0 1 0 7M5.6 6.6a9 9 0 0 0 0 12.8M18.4 6.6a9 9 0 0 1 0 12.8M10.4 13a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0',
  filter: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  damage: 'M3 5h18v14H3zM13 5l-3 6h4l-3 8'
};

function el(tag, cls, text) {
  var e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function iconEl(name) {
  var ns = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'set-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  var path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.appendChild(path);
  return svg;
}

function isOn(st) { return st.remote ? RemoteKeybinds.isEnabled() : !!cfg[st.key]; }

function toggle(st) {
  var next = !isOn(st);
  if (st.remote) return RemoteKeybinds.setEnabled(next);   // its onChange repaints
  cfg[st.key] = next;   // optimistic: the push that follows, or the GET below, has the saved value
  paint();
  sendCommand(st.cmd, { on: next }).catch(function () {});
  clearTimeout(resyncTimer);
  resyncTimer = setTimeout(refresh, 1200);
}

function buildTile(st) {
  var wrap = el('div', 'set-item');
  st.tile = el('button', 'lit set-tile');
  st.tile.title = st.title || st.label;
  var lbl = el('span', 'lbl');
  lbl.appendChild(iconEl(st.icon));
  lbl.appendChild(document.createTextNode(st.label));
  st.tile.appendChild(lbl);
  st.tile.onclick = function () { toggle(st); };
  wrap.appendChild(st.tile);
  wrap.appendChild(el('div', 'set-desc', st.desc));
  if (st.warn) wrap.appendChild(st.warnEl = el('div', 'set-warning', st.warn));
  return wrap;
}

function build() {
  var host = document.getElementById('set-groups');
  GROUPS.forEach(function (g) {
    var box = el('section', 'set-group');
    var head = el('div', 'set-head');
    head.appendChild(el('h2', 'set-heading', g.t));
    if (g.note) head.appendChild(el('span', 'set-note', g.note));
    box.appendChild(head);
    var tiles = el('div', 'set-tiles');
    g.settings.forEach(function (st) { tiles.appendChild(buildTile(st)); });
    box.appendChild(tiles);
    host.appendChild(box);
  });
}

// Updates the tiles in place, so the one just pressed keeps the keyboard focus.
function paint() {
  GROUPS.forEach(function (g) {
    g.settings.forEach(function (st) {
      st.tile.setAttribute('aria-pressed', isOn(st) ? 'true' : 'false');
      if (st.warnEl) st.warnEl.hidden = !cfg.remoteKeybindsSamePc;
    });
  });
}

function applyConfig(next) {
  cfg = Object.assign({}, next);   // a copy: toggle() writes to it
  panelEl.className = 'set-panel ready';
  paint();
}

function refresh() {
  return fetch('/keybinds-config', { cache: 'no-store' }).then(function (r) { return r.json(); })
    .then(applyConfig)
    .catch(function () { panelEl.className = 'set-panel unavailable'; });
}

window.addEventListener('message', function (e) {
  var m = e.data;
  if (m && m.mfd === true && m.type === 'keybinds-config-push') applyConfig(m.data || {});
});

build();
RemoteKeybinds.onChange(paint);   // also follows the toggle being changed in another tab
refresh();
