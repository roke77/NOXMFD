// RWR page — radar-warning scope. A pure reactive renderer driven by the shell over
// postMessage; single source of truth for BOTH layouts (full-screen iframe + split pane).
// See rwr.html for the message contract.

// Contacts: each 'rwr' postMessage carries nose-up plot data, already converted by ClientPage —
// { az (deg clockwise from nose), d (0..1 radius), tr (tier 0 search / 1 track / 2 lock),
// fr (0..1 ping freshness), n (label), k (kind) }.
var RWR_COL = ['var(--no-threat-white)', 'var(--no-threat-yellow)', 'var(--no-threat-red)'];
var rwrItems = [];
function rwrShort(n) {
  if (!n) return '';
  var s = String(n).split(/\s+/)[0].toUpperCase();
  return s.length > 7 ? s.slice(0, 7) : s;
}
function renderRwr() {
  var g = document.getElementById('rwr-contacts');
  if (!g) return;
  var cx = 500, cy = 500, R = 460, out = '';
  (rwrItems || []).forEach(function(c) {
    var a   = c.az * Math.PI / 180;
    var d   = Math.max(0, Math.min(1, c.d));
    var px  = cx + Math.sin(a) * d * R;
    var py  = cy - Math.cos(a) * d * R;
    var col = RWR_COL[c.tr] || RWR_COL[0];
    var isLock = c.tr === 2;
    var s   = 17;
    var op  = (typeof c.fr === 'number' ? Math.max(0, Math.min(1, c.fr)) : 1);
    out += '<g opacity="' + op.toFixed(3) + '">';
    out += '<polygon points="' + px + ',' + (py - s) + ' ' + (px + s) + ',' + py + ' ' +
           px + ',' + (py + s) + ' ' + (px - s) + ',' + py + '" fill="' + col + '"/>';
    if (isLock) {
      var b = 31, t = 11;
      out += '<g fill="none" stroke="' + col + '" stroke-width="4">';
      out += '<path d="M' + (px - b) + ' ' + (py - b + t) + ' V' + (py - b) + ' H' + (px - b + t) + '"/>';
      out += '<path d="M' + (px + b - t) + ' ' + (py - b) + ' H' + (px + b) + ' V' + (py - b + t) + '"/>';
      out += '<path d="M' + (px + b) + ' ' + (py + b - t) + ' V' + (py + b) + ' H' + (px + b - t) + '"/>';
      out += '<path d="M' + (px - b + t) + ' ' + (py + b) + ' H' + (px - b) + ' V' + (py + b - t) + '"/>';
      out += '</g>';
    }
    var right = px >= cx;
    var lx = px + (right ? 26 : -26);
    out += '<text x="' + lx.toFixed(1) + '" y="' + (py + 10).toFixed(1) + '" fill="' + col +
           '" text-anchor="' + (right ? 'start' : 'end') + '">' + rwrShort(c.n) + '</text>';
    out += '</g>';
  });
  g.innerHTML = out;
}
// Incoming missiles: { az, rng (km), st (seeker), nb, tti (s, absent = not closing) }, kept in list
// order (sortThreats) so the numbers on the darts and in the list can't disagree. A flickering spear
// (currentColor + the timer below) points from the missile's bearing in toward the player.
// rng always arrives in km (telemetry-source.js) — mwMetric (from the same 'mw' message,
// matching HSD/FCR/OBJ/WPT's own metric-flag convention) picks km vs nm for the label only;
// the dart's radial position (frac, below) stays km-based since RMAX is just a fixed geometry cap.
var mwItems = [];
var mwMetric = false;
function fmtMwRng(km) {
  return mwMetric ? km.toFixed(1) + ' km' : (km * 0.539957).toFixed(1) + ' nm';
}
// The list is off until the player turns it on. Kept in sessionStorage like MAP's FLW, so it survives
// this iframe reloading on a page change.
var VIEW_STORE_KEY = 'noxmfd.rwr.view';
var MAX_ROWS = 5;
var listOn = false;
function loadListOn() {
  try { return (JSON.parse(sessionStorage.getItem(VIEW_STORE_KEY) || 'null') || {}).list === true; } catch (_) { return false; }
}
// Whole seconds, as the list shows them: near-equal times don't swap rows every frame, and a row's
// colour always agrees with the time beside it.
function ttiSeconds(m) { return typeof m.tti === 'number' ? Math.round(m.tti) : Infinity; }
// Soonest impact first, not closing last. The sort is stable, so ties keep detection order.
function sortThreats(items) {
  return items.slice().sort(function(a, b) {
    var ta = ttiSeconds(a), tb = ttiSeconds(b);
    return ta === tb ? 0 : ta - tb;
  });
}
function threatColor(m) {
  var s = ttiSeconds(m);
  return s <= 8 ? 'var(--no-threat-red)' : s <= 15 ? 'var(--no-threat-orange)'
       : s < Infinity ? 'var(--no-threat-yellow)' : 'var(--no-threat-white)';
}
// Seeker names come from the game or a mod's missile, and end up in innerHTML.
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function listHtml(items) {
  var out = '<table><thead><tr><th>#</th><th>DIR</th><th>TYPE</th><th>RNG</th><th>TTI</th></tr></thead><tbody>';
  items.slice(0, MAX_ROWS).forEach(function(m, i) {
    var col = threatColor(m);
    // The arrow points to where the missile is, nose-up like the scope: up is ahead.
    out += '<tr><td><span class="num" style="background:' + col + '">' + (i + 1) + '</span></td>' +
           '<td><svg class="dir" viewBox="0 0 24 24"><path transform="rotate(' + m.az.toFixed(0) +
           ' 12 12)" d="M12 1L18.5 22L12 17.5L5.5 22Z" fill="' + col + '"/></svg></td>' +
           '<td style="color:' + col + '">' + esc(m.st) + '</td>' +
           '<td>' + fmtMwRng(m.rng) + '</td>' +
           '<td class="tti">' + (typeof m.tti === 'number' ? fmtTti(m.tti) : '--') + '</td></tr>';
  });
  out += '</tbody></table>';
  if (!items.length) out += '<div class="none">NO MISSILES INBOUND</div>';
  if (items.length > MAX_ROWS) out += '<div class="more">+' + (items.length - MAX_ROWS) + ' MORE</div>';
  return out;
}
// 'mw' arrives with every telemetry frame, missiles or not, so an unchanged list is left alone.
var listShown = '';
function renderList() {
  if (!listOn) return;
  var html = listHtml(mwItems);
  if (html !== listShown) document.getElementById('rwr-list').innerHTML = listShown = html;
}
// Where a missile's label starts (left edge, centre height) for a dart at mx,my. Kept inside the
// 1000-unit viewBox, which clips; one pushed sideways would cover its dart, so it goes above it.
function labelPos(lx, ly, width, rightSide, my) {
  var x0 = rightSide ? lx : lx - width;
  var x = Math.max(4, Math.min(996 - width, x0));
  var y = x === x0 ? ly : my - 38;
  return { x: x, y: Math.max(24, Math.min(974, y)) };
}
function renderThreats() {
  var g = document.getElementById('rwr-threats');
  if (!g) return;
  var cx = 500, cy = 500, R = 460, RIN = 60, RMAX = 6, out = '';   // RMAX = km mapped to the rim
  mwItems.forEach(function(m, i) {
    var a = m.az * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a);
    // Notch line (radar seekers): static dashed-yellow beam axis (diameter) through the player.
    if (typeof m.nb === 'number') {
      var na = m.nb * Math.PI / 180, ns = Math.sin(na), nc = Math.cos(na);
      out += '<line x1="' + (cx + ns * R).toFixed(1) + '" y1="' + (cy - nc * R).toFixed(1) +
             '" x2="' + (cx - ns * R).toFixed(1) + '" y2="' + (cy + nc * R).toFixed(1) +
             '" stroke="var(--no-threat-yellow)" stroke-width="3" stroke-dasharray="14 12"/>';
    }
    // Missile at a proximity radius (closer -> nearer centre), so the line shortens as it closes.
    var frac = Math.max(0, Math.min(1, m.rng / RMAX));
    var tr = RIN + 35 + frac * (R - (RIN + 35));
    var mx = cx + sn * tr,  my = cy - cs * tr;
    var ix = cx + sn * RIN, iy = cy - cs * RIN;
    out += '<line x1="' + mx.toFixed(1) + '" y1="' + my.toFixed(1) + '" x2="' + ix.toFixed(1) +
           '" y2="' + iy.toFixed(1) + '" stroke="var(--no-threat-red)" stroke-width="3" stroke-linecap="round"/>';
    var ux = -sn, uy = cs, qx = cs, qy = sn, HL = 36, HB = 8, HW = 10;   // slender dart (currentColor, flickers)
    out += '<polygon points="' + (mx + ux * HL).toFixed(1) + ',' + (my + uy * HL).toFixed(1) + ' ' +
           (mx - ux * HB + qx * HW).toFixed(1) + ',' + (my - uy * HB + qy * HW).toFixed(1) + ' ' +
           (mx - ux * HB - qx * HW).toFixed(1) + ',' + (my - uy * HB - qy * HW).toFixed(1) + '" fill="currentColor"/>';
    var lr = tr + 34;
    var label = (m.st ? m.st + ' ' : '') + fmtMwRng(m.rng);
    // Glyphs are 16.2 units wide: the page's font is monospace at 0.54em, drawn at 30 (rwr.css).
    var tag = listOn ? 38 : 0;
    var p = labelPos(cx + sn * lr, cy - cs * lr, label.length * 16.2 + tag, sn >= 0, my);
    if (listOn)
      out += '<rect x="' + p.x.toFixed(1) + '" y="' + (p.y - 16).toFixed(1) + '" width="28" height="34" fill="' + threatColor(m) +
             '"/><text x="' + (p.x + 14).toFixed(1) + '" y="' + (p.y + 11).toFixed(1) +
             '" fill="var(--no-black)" text-anchor="middle">' + (i + 1) + '</text>';
    out += '<text x="' + (p.x + tag).toFixed(1) + '" y="' + (p.y + 10).toFixed(1) + '" fill="var(--no-threat-red)">' + esc(label) + '</text>';
  });
  g.innerHTML = out;
}
function setListOn(on) {
  listOn = on;
  document.querySelector('.rwr-panel').classList.toggle('list-on', on);
  renderThreats();
  renderList();
  window.parent.postMessage({ mfd: true, type: 'rwr-list', on: on }, '*');   // lights the shell's LIST key
}
// Browser-only wiring, guarded so this file can also be require()'d under Node for the pure
// logic above (same pattern as hsd.js).
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('message', function(e) {
    var m = e.data;
    if (!m || !m.mfd) return;
    if (m.type === 'rwr') { rwrItems = Array.isArray(m.items) ? m.items : []; renderRwr(); }
    else if (m.type === 'mw') {
      mwItems = sortThreats(Array.isArray(m.items) ? m.items : []);
      mwMetric = !!m.metric;
      renderThreats();
      renderList();
    } else if (m.action === 'toggle-list') {
      setListOn(!listOn);
      try { sessionStorage.setItem(VIEW_STORE_KEY, JSON.stringify({ list: listOn })); } catch (_) {}
    }
  });
  // Flicker the missile layer red<->yellow on its own timer (~3.8 Hz), independent of the data
  // rate; only writes when a missile is present (children use currentColor).
  var mwFlip = false;
  setInterval(function() {
    var g = document.getElementById('rwr-threats');
    if (!g || !g.firstChild) return;
    mwFlip = !mwFlip;
    g.style.color = mwFlip ? 'var(--no-threat-yellow)' : 'var(--no-threat-red)';
  }, 130);
  renderRwr();
  setListOn(loadListOn());
}

if (typeof module !== 'undefined' && module.exports)
  module.exports = {
    sortThreats, threatColor, labelPos, loadListOn,
    fmtMwRngForTest: function (metric, km) { mwMetric = metric; return fmtMwRng(km); },
    listHtmlForTest: function (metric, items) { mwMetric = metric; return listHtml(items); },
  };
