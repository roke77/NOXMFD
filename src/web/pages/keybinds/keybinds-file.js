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

  // The shape InputLayerJson.ParseSetups accepts, which refuses the whole command otherwise.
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
      if (cur.length && tooLarge('inputdevice.import', JSON.stringify(cur.concat([p])))) { out.push(JSON.stringify(cur)); cur = []; }
      cur.push(p);
    });
    if (cur.length) out.push(JSON.stringify(cur));
    return out;
  }

  // { error } or { layer: the name of the layer it was saved from ("" = none), text: the compact binds
  // JSON to send, profiles: texts to send, each its own command, names: the devices with binds in it,
  // known, unknown } — known/unknown count the file's binds this version has (by id, against the
  // page's current bind list) and doesn't.
  function check(text, ids) {
    let f;
    try { f = JSON.parse(text); } catch (e) { return { error: 'NOT A KEYBINDS FILE' }; }
    if (!f || f.format !== FORMAT || !f.binds || typeof f.binds !== 'object' || Array.isArray(f.binds)) {
      return { error: 'NOT A KEYBINDS FILE' };
    }
    if (!(f.version >= 1 && f.version <= VERSION)) return { error: 'MADE BY A NEWER NO XMFD — UPDATE THE MOD FIRST' };
    const profiles = f.version >= 2 && Array.isArray(f.profiles) ? f.profiles : [];
    if (!profiles.every(validProfile)) return { error: 'DAMAGED DEVICE IN THIS FILE' };
    const compact = JSON.stringify({ format: f.format, version: f.version, binds: f.binds });
    const batches = batch(profiles);
    if (tooLarge('keybind.import', compact) || batches.some(function (t) { return tooLarge('inputdevice.import', t); })) return { error: 'FILE TOO LARGE' };
    const have = new Set(ids);
    let known = 0, unknown = 0;
    Object.keys(f.binds).forEach(function (id) { if (have.has(id)) known++; else unknown++; });
    if (!known && !profiles.length) return { error: 'NO KEYBINDS THIS VERSION KNOWS' };
    return { layer: typeof f.layer === 'string' ? f.layer.trim().slice(0, 32) : '', text: compact, profiles: batches, names: profiles.filter(function (p) { return Object.keys(p.binds).length; }).map(function (p) { return p.name; }), known: known, unknown: unknown };
  }

  const api = { check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeybindsFile = api;
})(typeof self !== 'undefined' ? self : this);
