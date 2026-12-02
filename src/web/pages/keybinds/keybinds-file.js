// The KEY page's IMPORT check, run on a picked file before anything is sent (KeybindFile.cs is the
// format; Keybinds.Import re-checks server-side as the real source of truth). POST /command can't
// report a refusal back, so a wrong file has to be caught here to say so.
(function (root) {
  const FORMAT = 'noxmfd-keybinds';
  const VERSION = 1;
  const MAX_COMMAND_BYTES = 16 * 1024;   // CommandEndpoint.MaxCommandBodyBytes

  // { error } or { text: the compact JSON to send, known, unknown } — known/unknown count the
  // file's binds this version has (by id, against the page's current bind list) and doesn't.
  function check(text, ids) {
    let f;
    try { f = JSON.parse(text); } catch (e) { return { error: 'NOT A KEYBINDS FILE' }; }
    if (!f || f.format !== FORMAT || !f.binds || typeof f.binds !== 'object' || Array.isArray(f.binds)) {
      return { error: 'NOT A KEYBINDS FILE' };
    }
    if (!(f.version >= 1 && f.version <= VERSION)) return { error: 'MADE BY A NEWER NO XMFD — UPDATE THE MOD FIRST' };
    const compact = JSON.stringify(f);
    if (JSON.stringify({ cmd: 'keybind.import', text: compact }).length > MAX_COMMAND_BYTES) return { error: 'FILE TOO LARGE' };
    const have = new Set(ids);
    let known = 0, unknown = 0;
    Object.keys(f.binds).forEach(function (id) { if (have.has(id)) known++; else unknown++; });
    if (!known) return { error: 'NO KEYBINDS THIS VERSION KNOWS' };
    return { text: compact, known: known, unknown: unknown };
  }

  // A layer's EXPORT: the game PC's file (`text`, from /keybinds-export) with the keyboard key of
  // every layer bind swapped for the layer's (`keys`, missing = unbound). Joystick binds stay in, so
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
    return '{\n  "format": "' + FORMAT + '",\n  "version": ' + VERSION + ',\n  "binds": {\n' + lines.join(',\n') + '\n  }\n}\n';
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

  const api = { check, withLayerKeys, layerKeys };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeybindsFile = api;
})(typeof self !== 'undefined' ? self : this);
