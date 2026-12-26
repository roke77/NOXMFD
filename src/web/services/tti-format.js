// Linked as a classic <script> before the page's own script, so `fmtTti` is a plain global.
//
// "M:SS", the format HudTtiMath.FormatTti (src/plugin/Hud/HudTtiMath.cs) gives the native HUD cue, so
// a time to impact reads the same on the HUD, TGT and RWR.
function fmtTti(seconds) {
  const total = Math.round(seconds);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

if (typeof module !== 'undefined') module.exports = { fmtTti };
