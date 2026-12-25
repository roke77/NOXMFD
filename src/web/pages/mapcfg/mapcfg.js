// Reads /rates-config once on load for the controls' starting position. Slider label
// updates live on 'input'; rates.set only fires on 'change' — a ConfigEntry.Value write does a
// synchronous .cfg save, too costly to run on every drag tick.

if (window.parent !== window) {
  var back = document.querySelector('.mcfg-back');
  if (back) back.remove();
}

var panelEl = document.getElementById('mcfg-panel');

var DEFAULT_FAST_HZ = 10;      // matches RatesConfig.cs Bind() default
var DEFAULT_CONTACT_HZ = 4;    // matches RatesConfig.cs Bind() default
var DEFAULT_SHOW_PLAYER_NAMES = false;   // matches RatesConfig.cs Bind() default
var DEFAULT_CALLSIGN_COLORS = true;      // matches RatesConfig.cs Bind() default
var DEFAULT_OPACITY = 100;               // matches RatesConfig.cs Bind() default
var DEFAULT_FILTERED = 'game';           // matches RatesConfig.cs Bind() default
var DEFAULT_BLEND = false;               // matches RatesConfig.cs Bind() default

var showPlayerNames = DEFAULT_SHOW_PLAYER_NAMES;
var callsignColors = DEFAULT_CALLSIGN_COLORS;
var blendOverlaps = DEFAULT_BLEND;

function setSlider(prefix, hz) {
  var slider = document.getElementById('mcfg-' + prefix + '-slider');
  var val    = document.getElementById('mcfg-' + prefix + '-val');
  slider.value = hz;
  val.textContent = hz + ' Hz';
}

document.getElementById('mcfg-tlm-slider').oninput = function () {
  document.getElementById('mcfg-tlm-val').textContent = this.value + ' Hz';
};
document.getElementById('mcfg-tlm-slider').onchange = function () {
  sendCommand('rates.set', { group: 'fast', hz: Number(this.value) }).catch(function () {});
};

document.getElementById('mcfg-contact-slider').oninput = function () {
  document.getElementById('mcfg-contact-val').textContent = this.value + ' Hz';
};
document.getElementById('mcfg-contact-slider').onchange = function () {
  sendCommand('rates.set', { group: 'contact', hz: Number(this.value) }).catch(function () {});
};

function setShowPlayerNames(on) {
  showPlayerNames = !!on;
  var btn = document.getElementById('mcfg-show-player-names-btn');
  btn.textContent = showPlayerNames ? 'ON' : 'OFF';
  btn.classList.toggle('on', showPlayerNames);
}

document.getElementById('mcfg-show-player-names-btn').onclick = function () {
  setShowPlayerNames(!showPlayerNames);
  sendCommand('rates.set', {
    group: 'mapShowPlayerNames',
    wname: showPlayerNames ? 'on' : 'off',
    on: showPlayerNames
  }).catch(function () {});
};

function setCallsignColors(on) {
  callsignColors = !!on;
  var btn = document.getElementById('mcfg-callsign-colors-btn');
  btn.textContent = callsignColors ? 'ON' : 'OFF';
  btn.classList.toggle('on', callsignColors);
}

function sendCallsignColors() {
  sendCommand('rates.set', {
    group: 'mapCallsignColors',
    wname: callsignColors ? 'on' : 'off',
    on: callsignColors
  }).catch(function () {});
}

document.getElementById('mcfg-callsign-colors-btn').onclick = function () {
  setCallsignColors(!callsignColors);
  sendCallsignColors();
};

var opacitySlider = document.getElementById('mcfg-opacity-slider');

function setOpacity(percent) {
  opacitySlider.value = percent;
  document.getElementById('mcfg-opacity-val').textContent = percent + '%';
}

function sendOpacity() {
  sendCommand('rates.set', { group: 'mapContactOpacity', index: Number(opacitySlider.value) }).catch(function () {});
}

opacitySlider.oninput = function () { setOpacity(this.value); };
opacitySlider.onchange = sendOpacity;

var filteredButtons = document.querySelectorAll('#mcfg-filtered-row .mcfg-choice');

function setFiltered(style) {
  filteredButtons.forEach(function (btn) { btn.classList.toggle('active', btn.dataset.style === style); });
}

function sendFiltered(style) {
  sendCommand('rates.set', { group: 'mapFilteredContacts', wname: style }).catch(function () {});
}

filteredButtons.forEach(function (btn) {
  btn.onclick = function () {
    setFiltered(btn.dataset.style);
    sendFiltered(btn.dataset.style);
  };
});

function setBlend(on) {
  blendOverlaps = !!on;
  var btn = document.getElementById('mcfg-blend-btn');
  btn.textContent = blendOverlaps ? 'ON' : 'OFF';
  btn.classList.toggle('on', blendOverlaps);
}

function sendBlend() {
  sendCommand('rates.set', {
    group: 'mapBlendOverlaps',
    wname: blendOverlaps ? 'on' : 'off',
    on: blendOverlaps
  }).catch(function () {});
}

document.getElementById('mcfg-blend-btn').onclick = function () {
  setBlend(!blendOverlaps);
  sendBlend();
};

document.getElementById('mcfg-reset').onclick = function () {
  setSlider('tlm', DEFAULT_FAST_HZ);
  setSlider('contact', DEFAULT_CONTACT_HZ);
  setShowPlayerNames(DEFAULT_SHOW_PLAYER_NAMES);
  sendCommand('rates.set', { group: 'fast', hz: DEFAULT_FAST_HZ }).catch(function () {});
  sendCommand('rates.set', { group: 'contact', hz: DEFAULT_CONTACT_HZ }).catch(function () {});
  sendCommand('rates.set', { group: 'mapShowPlayerNames', wname: 'off', on: false }).catch(function () {});
  setCallsignColors(DEFAULT_CALLSIGN_COLORS);
  sendCallsignColors();
  setOpacity(DEFAULT_OPACITY);
  sendOpacity();
  setFiltered(DEFAULT_FILTERED);
  sendFiltered(DEFAULT_FILTERED);
  setBlend(DEFAULT_BLEND);
  sendBlend();
};

fetch('/rates-config')
  .then(function (r) { return r.json(); })
  .then(function (cfg) {
    setSlider('tlm', cfg.fastHz);
    setSlider('contact', cfg.contactHz);
    setShowPlayerNames(cfg.mapShowPlayerNames);
    // An older plugin doesn't send the fields below: keep their defaults and show no hint.
    setCallsignColors(cfg.mapCallsignColors !== false);
    document.getElementById('mcfg-callsign-hint').hidden = cfg.callsignSet !== false;
    setOpacity(cfg.mapContactOpacity || DEFAULT_OPACITY);
    setFiltered(cfg.mapFilteredContacts || DEFAULT_FILTERED);
    setBlend(cfg.mapBlendOverlaps);
    panelEl.classList.remove('unavailable');
  })
  .catch(function () { panelEl.classList.add('unavailable'); });
