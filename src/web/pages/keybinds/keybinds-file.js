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

  const api = { check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeybindsFile = api;
})(typeof self !== 'undefined' ? self : this);
