// How MAP draws a contact's icon under MAP CFG's icon settings, split out of map.js so it carries
// no canvas or DOM refs and can be unit-checked in Node (map-icon-style.test.js) — same treatment
// as map-hit.js.
(function (root) {
  const STALE_ALPHA = 0.5;   // faded icon opacity for a stale contact (F2)
  // FILTERED CONTACTS: how a unit the TGT filters exclude (u.ex, TargetListSelector.CheckExclusions)
  // is marked. `dim` multiplies the colour, `alpha` the opacity. "game" copies the in-game map, which
  // multiplies the icon's whole RGBA by 0.67 (UnitMapIcon_UpdateColor).
  const FILTERED = {
    dark:   { dim: 0.4,  alpha: 1 },
    game:   { dim: 0.67, alpha: 0.67 },
    bright: { dim: 0.85, alpha: 0.85 },
  };

  // The settings a telemetry frame carries. A frame without them (an older plugin, a preview
  // capture) reads as the defaults.
  function settings(frame) {
    return {
      opacity: frame.contactOpacity > 0 ? Math.min(frame.contactOpacity, 100) / 100 : 1,
      filtered: FILTERED[frame.filteredContacts] || FILTERED.game,
      // `screen` adds the icon's light to what is under it instead of covering it.
      blend: frame.blendOverlaps ? 'screen' : 'source-over',
    };
  }

  // {dim, alpha} for one contact. dim 1 = the contact's own colour.
  function contact(u, s) {
    return {
      dim: u.ex ? s.filtered.dim : 1,
      alpha: s.opacity * (u.st ? STALE_ALPHA : 1) * (u.ex ? s.filtered.alpha : 1),
    };
  }

  const api = { settings, contact };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MapIconStyle = api;
})(typeof self !== 'undefined' ? self : this);
