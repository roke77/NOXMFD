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

  // Joystick sources (docs/keybind-device-profiles.md). A bind's `joy` / `axis` is a list with one
  // entry per device that has it: {d, b} or {d, a, inv}, where d is the device's 1-based place in the
  // config's `devices` (0 = answers to every device).
  function sourceText(s) {
    const button = s.b !== undefined;
    if (s.d === 0) return (button ? 'JOY ' : 'AXIS ') + (button ? s.b : s.a);
    return 'J' + s.d + (button ? ' B' + s.b : ' A' + s.a);
  }

  // Hover text for a source: the profile's name, and its device's when they differ.
  function sourceTitle(s, devices) {
    const dev = devices[s.d - 1];
    if (!dev) return 'Any device';
    return dev.name + (dev.device && dev.device !== dev.name ? ' (' + dev.device + ')' : '') + (dev.on ? '' : ' · not connected');
  }

  // The sources to show: one profile's when `only` is its id, otherwise what fires now. A profile
  // running on a device it wasn't recognized on (`asks`) is hidden, function by function, behind that
  // device's own profile, as DeviceProfiles.Live does.
  function visibleSources(list, devices, only) {
    if (only) return list.filter(function (s) { return s.d > 0 && devices[s.d - 1] && devices[s.d - 1].id === only; });
    return list.filter(function (s) {
      if (s.d === 0) return true;
      const dev = devices[s.d - 1];
      if (!dev || !dev.on) return false;
      return !dev.asks || !list.some(function (o) { return o.d > 0 && devices[o.d - 1] && devices[o.d - 1].key === dev.asks.key; });
    });
  }

  // binds with their joy/axis lists narrowed to visibleSources; copies, so an optimistic edit on the
  // page never alters the received config.
  function viewBinds(binds, devices, only) {
    return binds.map(function (b) {
      const v = Object.assign({}, b);
      if (b.joy) v.joy = visibleSources(b.joy, devices, only);
      if (b.axis) v.axis = visibleSources(b.axis, devices, only);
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

  const api = { GROUPS, build, isBound, sourceText, sourceTitle, viewBinds, searchText, usesKey, keyClash };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeybindsGroups = api;
})(typeof self !== 'undefined' ? self : this);
