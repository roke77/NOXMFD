// The "4.5 nm" / "8.4 km" range format of TGT, TD and OBJ (issue #84), the same one WPT
// (wpt-route.js) and RWR draw. The unit follows the player's Metric/Imperial preference
// (PlayerSettings.unitSystem).
export function fmtRng(r, metric) {
  if (typeof r !== 'number' || !isFinite(r)) return '—';
  if (metric) return r.toFixed(1) + ' km';
  return (r * 0.539957).toFixed(1) + ' nm';
}
