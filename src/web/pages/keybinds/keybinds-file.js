// The KEY page's IMPORT check, run on a picked file before anything is sent (KeybindFile.cs is the
// format; Keybinds.Import re-checks server-side as the real source of truth). POST /command can't
// report a refusal back, so a wrong file has to be caught here to say so.
(function (root) {
  const FORMAT = 'noxmfd-keybinds';
  const VERSION = 2;
  const MAX_COMMAND_BYTES = 16 * 1024;   // CommandEndpoint.MaxCommandBodyBytes

  // The byte count CommandEndpoint sees, not the string length: a device name can be non-ASCII.
  function tooLarge(cmd, text) {
    return new TextEncoder().encode(JSON.stringify({ cmd: cmd, text: text })).length > MAX_COMMAND_BYTES;
  }

  // The shape DeviceProfileStore.ParseProfile accepts, which refuses the whole command otherwise.
  function isObject(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function validIndex(n) { return Number.isInteger(n) && n >= 0 && n <= 9999; }
  function validProfile(p) {
    return isObject(p) && typeof p.name === 'string' && !!p.name.trim() && isObject(p.binds) &&
      Object.keys(p.binds).every(function (id) {
        const b = p.binds[id];
        return isObject(b) && validIndex(b.joy) !== validIndex(b.axis);
      });
  }

  // Profiles as JSON arrays that each fit one command. As many as fit go together, because the plugin
  // tells two identical devices apart only within one command.
  function batch(profiles) {
    const out = [];
    let cur = [];
    profiles.forEach(function (p) {
      if (cur.length && tooLarge('deviceprofile.import', JSON.stringify(cur.concat([p])))) { out.push(JSON.stringify(cur)); cur = []; }
      cur.push(p);
    });
    if (cur.length) out.push(JSON.stringify(cur));
    return out;
  }

  // { error } or { text: the compact binds JSON to send, profiles: texts to send, each its own command,
  // names: those profiles' names, known, unknown } — known/unknown count the file's binds this version
  // has (by id, against the page's current bind list) and doesn't.
  function check(text, ids) {
    let f;
    try { f = JSON.parse(text); } catch (e) { return { error: 'NOT A KEYBINDS FILE' }; }
    if (!f || f.format !== FORMAT || !f.binds || typeof f.binds !== 'object' || Array.isArray(f.binds)) {
      return { error: 'NOT A KEYBINDS FILE' };
    }
    if (!(f.version >= 1 && f.version <= VERSION)) return { error: 'MADE BY A NEWER NO XMFD — UPDATE THE MOD FIRST' };
    const profiles = f.version >= 2 && Array.isArray(f.profiles) ? f.profiles : [];
    if (!profiles.every(validProfile)) return { error: 'DAMAGED DEVICE PROFILE IN THIS FILE' };
    const compact = JSON.stringify({ format: f.format, version: f.version, binds: f.binds });
    const batches = batch(profiles);
    if (tooLarge('keybind.import', compact) || batches.some(function (t) { return tooLarge('deviceprofile.import', t); })) return { error: 'FILE TOO LARGE' };
    const have = new Set(ids);
    let known = 0, unknown = 0;
    Object.keys(f.binds).forEach(function (id) { if (have.has(id)) known++; else unknown++; });
    if (!known && !profiles.length) return { error: 'NO KEYBINDS THIS VERSION KNOWS' };
    return { text: compact, profiles: batches, names: profiles.map(function (p) { return p.name; }), known: known, unknown: unknown };
  }

  // One device's EXPORT: `text` (from /keybinds-export) with no keyboard keys and only the named profile.
  function onlyProfile(text, name) {
    const f = JSON.parse(text);
    return JSON.stringify(Object.assign(f, { binds: {}, profiles: f.profiles.filter(function (p) { return p.name === name; }) }), null, 2) + '\n';
  }

  // A layer's EXPORT: the game PC's file (`text`, from /keybinds-export) with the keyboard key of
  // every layer bind swapped for the layer's (`keys`, missing = unbound). Device profiles stay in, so
  // the file is a whole set: imported on the game PC it doesn't wipe joystick binds, and imported
  // into a layer only the layer binds' keys are taken (layerKeys). One bind per line, as
  // KeybindFile.Build writes it.
  function withLayerKeys(text, keys, isLayerBind) {
    const f = JSON.parse(text);
    Object.keys(keys).forEach(function (id) { if (!f.binds[id]) f.binds[id] = {}; });
    Object.keys(f.binds).forEach(function (id) {
      if (!isLayerBind(id)) return;
      const b = Object.assign({}, f.binds[id]);
      delete b.key;
      f.binds[id] = keys[id] ? Object.assign({ key: keys[id] }, b) : b;
    });
    const lines = Object.keys(f.binds).map(function (id) { return '    ' + JSON.stringify(id) + ': ' + JSON.stringify(f.binds[id]); });
    const profiles = (f.profiles || []).map(function (p) { return '\n    ' + JSON.stringify(p); });
    return '{\n  "format": "' + FORMAT + '",\n  "version": ' + VERSION + ',\n  "binds": {\n' + lines.join(',\n') +
      '\n  },\n  "profiles": [' + profiles.join(',') + '\n  ]\n}\n';
  }

  // An IMPORT into a layer: {bindId: key} for the file's layer binds this version has, "" where the
  // file lists the bind with no key (unbound, as a game PC import would leave it). `text` is check's.
  function layerKeys(text, ids, isLayerBind) {
    const binds = JSON.parse(text).binds, have = new Set(ids), keys = {};
    Object.keys(binds).forEach(function (id) {
      if (have.has(id) && isLayerBind(id)) keys[id] = (binds[id] && typeof binds[id].key === 'string') ? binds[id].key : '';
    });
    return keys;
  }

  const api = { check, onlyProfile, withLayerKeys, layerKeys };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeybindsFile = api;
})(typeof self !== 'undefined' ? self : this);
