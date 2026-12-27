// The KEY page's grouping and bind-text logic, split out of keybinds.js so it carries no DOM refs and
// can be unit-checked in Node (see keybinds-groups.test.js).
(function (root) {
  // The registry's sections are persistence-shaped; the page reads them in flight order instead.
  // Each group lists sub-sections that claim binds by server section title or by id. `note` names
  // the server section whose shared-behaviour note applies when it isn't the sub-section's own
  // title. A bind no sub-section claims lands in a trailing OTHER group under its own section, so a
  // newly registered keybind shows up without touching this table.
  function sec(t, pick, noteFrom) { return { t: t, pick: pick, noteFrom: noteFrom || t }; }
  function inSection(title) { return function (b) { return b.section === title; }; }
  function idMatches(re) { return function (b) { return re.test(b.id); }; }

  var GROUPS = [
    { id: 'systems', n: '01', t: 'SYSTEMS', secs: [
      sec('POWER · ENGINE · RADAR', idMatches(/^(power|engine|radar)-/)),
      sec('MASTER ARM', idMatches(/^master-arms-/)),
      sec('GEAR', inSection('GEAR')) ] },
    { id: 'combat', n: '02', t: 'COMBAT', secs: [
      sec('COMBAT MODE', idMatches(/^combat-mode-/), 'IMMERSION OPTIONS'),
      sec('WEAPONS', inSection('WEAPONS')),
      sec('COUNTERMEASURES', inSection('COUNTERMEASURES')) ] },
    { id: 'sensors', n: '03', t: 'SENSORS', secs: [
      sec('TGT', inSection('TGT')),
      sec('TGP', inSection('TGP')) ] },
    { id: 'displays', n: '04', t: 'DISPLAY CONTROL', secs: [
      sec('SOI', inSection('SOI')),
      sec('CURSOR', inSection('CURSOR')) ] },
    { id: 'nav', n: '05', t: 'NAVIGATION', secs: [
      sec('MAP', inSection('MAP')) ] },
    { id: 'setup', n: '06', t: 'MFD SETUP', secs: [
      sec('MASTER MODES', inSection('MASTER MODES')),
      sec('LAYOUT', inSection('LAYOUT')),
      sec('LAYOUT PRESETS', inSection('LAYOUT PRESETS')),
      sec('HUD PRESETS', inSection('HUD PRESETS')),
      sec('TGT PRESETS', inSection('TGT PRESETS')),
      sec('MISC', function (b) {
        return b.id === 'units-toggle' || b.id === 'compact-hud-toggle' || b.id === 'internal-mfd-poc-toggle';
      }) ] }
  ];

  function isBound(b) {
    return !!b.key || !!(b.joy && b.joy.length) || !!(b.axis && b.axis.length);
  }

  // Joystick sources (docs/input-layers.md). A bind's `joy` / `axis` is a list with one
  // entry per device that has it: {d, b} or {d, a, inv}, where d is the device's 1-based place in the
  // config's `devices` (0 = answers to every device).
  function sourceText(s) {
    const button = s.b !== undefined;
    if (s.d === 0) return (button ? 'JOY ' : 'AXIS ') + (button ? s.b : s.a);
    return 'J' + s.d + (button ? ' B' + s.b : ' A' + s.a);
  }

  // The table's device columns: the connected devices, those with no binds yet last, then the unplugged
  // ones, so the column that stays in view is one in use. ANY DEVICE ends the list when a bind answers
  // to every controller. Hidden devices are left out. `n` is the source's d (-1 = none yet),
  // `id` what a command names the device by.
  function columns(binds, devices, newDevices) {
    const cols = devices.map(function (d, i) { return { n: i + 1, id: d.id, name: d.name, device: d.device, on: !!d.on, hidden: !!d.hidden }; })
      .filter(function (c) { return !c.hidden; });
    newDevices.forEach(function (n) { cols.push({ n: -1, id: n.key, name: n.name, device: n.name, on: true, isNew: true }); });
    cols.sort(function (a, b) { return b.on - a.on; });
    if (binds.some(function (b) { return !!sourceOn(b, 0); })) cols.push({ n: 0, id: 'any', name: 'Any device', device: '', on: true });
    return cols;
  }

  // The button or axis a bind has on the device at place n, or null.
  function sourceOn(b, n) {
    return (b.joy || b.axis || []).filter(function (s) { return s.d === n; })[0] || null;
  }

  // The binds with one input layer's values; copies, so an optimistic edit on the page never alters
  // the received config. A row keeps its shape: what it can't take (`joy` on a key-only row) stays absent.
  function layerView(binds, layer) {
    return binds.map(function (b) {
      const v = Object.assign({}, b);
      if (b.key !== undefined) v.key = layer ? layer.keys[b.id] || '' : b.key;
      ['joy', 'axis'].forEach(function (k) {
        if (b[k]) v[k] = (layer ? layer[k][b.id] || [] : b[k]).map(function (s) { return Object.assign({}, s); });
      });
      return v;
    });
  }

  // What the search box matches against: label, description and whichever bindings are set.
  function searchText(b, displayName) {
    var parts = [b.label, b.description || ''];
    if (b.key) parts.push(displayName(b.key));
    (b.joy || []).forEach(function (s) { parts.push(sourceText(s)); });
    (b.axis || []).forEach(function (s) { parts.push(sourceText(s)); });
    return parts.join(' ').toLowerCase();
  }

  // binds → [{id, n, t, secs:[{id, t, note, rows, bound}], bound, all}] — unfiltered, so the rail and
  // the header count stay the same while searching. `notes` is {server section title: note}.
  function build(binds, notes) {
    var claimed = {};
    var groups = GROUPS.map(function (g) {
      return { id: g.id, n: g.n, t: g.t, secs: g.secs.map(function (s, i) {
        var rows = binds.filter(function (b) {
          if (claimed[b.id] || !s.pick(b)) return false;
          claimed[b.id] = true;
          return true;
        });
        return { id: g.id + '-' + i, t: s.t, note: notes[s.noteFrom] || '', rows: rows };
      }) };
    });
    var rest = binds.filter(function (b) { return !claimed[b.id]; });
    if (rest.length) {
      var titles = [];
      rest.forEach(function (b) { if (titles.indexOf(b.section) < 0) titles.push(b.section); });
      groups.push({ id: 'other', n: '07', t: 'OTHER', secs: titles.map(function (t, i) {
        return { id: 'other-' + i, t: t, note: notes[t] || '',
                 rows: rest.filter(function (b) { return b.section === t; }) };
      }) });
    }
    groups.forEach(function (g) {
      g.secs = g.secs.filter(function (s) { return s.rows.length; });
      g.secs.forEach(function (s) { s.bound = s.rows.filter(isBound).length; });
      g.all = g.secs.reduce(function (n, s) { return n + s.rows.length; }, 0);
      g.bound = g.secs.reduce(function (n, s) { return n + s.bound; }, 0);
    });
    return groups.filter(function (g) { return g.secs.length; });
  }

  // "Find by key press" and the clash check match a press against the binds using exactly it, not a
  // substring (a typed "g" would match every name containing a g). For a joystick button the plugin
  // names the binds itself (cfg.lastPress.binds).
  function usesKey(key) { return function (b) { return !!key && b.key === key; }; }
  // Whether giving `key` to bind `id` would share it with another bind.
  function keyClash(binds, id, key) { return binds.some(function (b) { return b.id !== id && usesKey(key)(b); }); }

  // An axis cell's bar for a value of -1 to 1, in percent of the cell, and its text. It runs from the
  // middle, or for a slider from the left end.
  function axisBar(value, inverted, slider) {
    var at = 50 + 50 * (inverted ? -value : value), from = slider ? 0 : 50;
    var n = Math.round(slider ? at : (at - 50) * 2) || 0;   // || 0: never "-0"
    return { left: Math.min(from, at), width: Math.abs(at - from), text: (n > 0 && !slider ? '+' : '') + n + '%' };
  }

  const api = { GROUPS, build, isBound, sourceText, sourceOn, columns, layerView, searchText, usesKey, keyClash, axisBar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeybindsGroups = api;
})(typeof self !== 'undefined' ? self : this);
