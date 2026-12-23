// STAT page (issue #117, docs/flight-lead-page.md) — squad fuel and munitions for the squad's leader.
// Bootstraps from GET /squad and GET /stat-state, then follows the shell's SSE relay
// (docs/sse-push-refactor.md). Read-only: it sends no commands.
import { createPadCursor } from '/assets/services/pad-cursor.js';
import { CATEGORIES, buildRows, buildTotal, categoryLabel, fuelClass, gunPct } from './stat-rows.js';

if (window.parent !== window) document.querySelector('.stat-back').remove();

const panelEl       = document.getElementById('stat-panel');
const unavailableEl = document.getElementById('stat-unavailable');
const bodyEl        = document.getElementById('stat-body');
const titleEl       = document.getElementById('stat-title');
const noteEl        = document.getElementById('stat-note');
const colsEl        = document.getElementById('stat-cols');
const rowsEl        = document.getElementById('stat-rows');
const totalEl       = document.getElementById('stat-total');

let squad = null;   // /squad's {ready, state}
let stat = null;     // /stat-state's {pilots}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

['PILOT', 'FUEL'].concat(CATEGORIES.map(function (c) { return c.label; }))
  .forEach(function (t) { colsEl.append(el('span', '', t)); });

function whoCell(name, aircraft) {
  const e = el('span', 'stat-who');
  e.append(el('span', 'stat-call', name));
  if (aircraft) e.append(el('span', 'stat-ac', aircraft));
  return e;
}
function fuelCell(fuel) {
  const e = el('span', 'stat-fuel ' + fuelClass(fuel));
  if (fuel !== null) {
    const bar = el('span', 'stat-bar'), fill = el('i');
    fill.style.width = fuel + '%';
    bar.append(fill);
    e.append(bar);
  }
  e.append(el('b', '', fuel === null ? '–' : fuel + '%'));
  return e;
}
function ammoCell(cat, sum) {
  const e = el('span', 'stat-n' + (!sum.full ? ' none' : !sum.ammo ? ' out' : ''));
  e.append(el('span', 'k', cat.label));
  if (!sum.full) e.append('–');
  else if (cat.pct) e.append(gunPct(sum) + '%');
  else e.append(String(sum.ammo), el('small', '', '/' + sum.full));
  return e;
}
function cells(name, aircraft, r) {
  return [whoCell(name, aircraft), fuelCell(r.fuel)]
    .concat(CATEGORIES.map(function (c) { return ammoCell(c, r.sums[c.id]); }));
}
function weaponLine(w) {
  const e = el('div');
  e.append(el('span', 'cat', categoryLabel(w.cat)), el('span', '', w.name),
           el('span', w.full && !w.ammo ? 'out' : '', w.full ? w.ammo + '/' + w.full : ''));
  return e;
}

// SteamID -> the pilot's elements. Kept across updates, so an open weapon list, keyboard focus and a
// tap in progress all survive one.
const pilotEls = new Map();
function pilotFor(id) {
  let p = pilotEls.get(id);
  if (p) return p;
  p = { root: el('div', 'stat-pilot'), row: el('button', 'stat-row pad-hoverable'), detail: el('div', 'stat-detail') };
  p.row.type = 'button';
  p.row.setAttribute('aria-expanded', 'false');
  p.detail.hidden = true;
  p.row.addEventListener('click', function () {
    p.detail.hidden = !p.detail.hidden;
    p.row.setAttribute('aria-expanded', String(!p.detail.hidden));
  });
  p.root.append(p.row, p.detail);
  pilotEls.set(id, p);
  return p;
}

function render() {
  if (!squad) return;
  const s = squad.state;
  const leading = squad.ready && s && s.role === 'leader';
  bodyEl.hidden = !leading;
  unavailableEl.hidden = leading;
  if (!leading) {
    unavailableEl.textContent = !squad.ready
      ? 'Squad requires Steam. Unavailable on this launch.'
      : 'Squad status is for the squad leader. Create a squad on the SQD page to use it.';
    return;
  }

  const rows = buildRows(s, stat);
  titleEl.textContent = (s.callsign + ' ' + s.flight).trim();
  noteEl.textContent = rows.filter(function (r) { return r.aircraft; }).length + ' OF ' + rows.length + ' FLYING';

  const ids = new Set(rows.map(function (r) { return r.id; }));
  pilotEls.forEach(function (p, id) { if (!ids.has(id)) { p.root.remove(); pilotEls.delete(id); } });
  rows.forEach(function (r, i) {
    const p = pilotFor(r.id);
    p.root.classList.toggle('self', r.self);
    p.row.replaceChildren.apply(p.row, cells(r.name, r.aircraft || 'NO AIRCRAFT', r));
    p.detail.replaceChildren.apply(p.detail, r.weapons.length
      ? r.weapons.map(weaponLine) : [weaponLine({ cat: null, name: 'NO WEAPONS' })]);
    if (rowsEl.children[i] !== p.root) rowsEl.insertBefore(p.root, rowsEl.children[i] || null);
  });
  totalEl.replaceChildren.apply(totalEl, cells('SQUAD', '', buildTotal(rows)));
}

function applySquad(s) { if (s) { squad = s; render(); } }
function applyStat(s) { if (s) { stat = s; render(); } }

// One-time bootstrap fetches, for the gap before the shell's first push and for a page opened with no
// shell around it.
function load(url, apply) {
  fetch(url).then(function (r) { return r.ok ? r.json() : null; }).then(apply).catch(function () {});
}
load('/squad', applySquad);
load('/stat-state', applyStat);

// ── PAD cursor (docs/page-cursor.md) — same fixed-position crosshair SQD uses. ─────────
const cursor = createPadCursor({
  el: document.getElementById('pad-cursor'),
  clampRect: () => ({ dx: 0, dy: 0, dw: window.innerWidth, dh: window.innerHeight }),
  onSelect: function (x, y) { const t = rowAt(x, y); if (t) t.click(); },
  onMove: function (x, y) {
    const t = x == null ? null : rowAt(x, y);
    if (t === hoveredEl) return;
    if (hoveredEl) hoveredEl.classList.remove('pad-hover');
    hoveredEl = t;
    if (hoveredEl) hoveredEl.classList.add('pad-hover');
  },
});
let hoveredEl = null;
function rowAt(x, y) {
  const raw = document.elementFromPoint(x, y);
  return raw && raw.closest('.pad-hoverable');
}

// Zoom In/Out scrolls, same as SQD/TD/WPT: nothing here to zoom (docs/page-cursor.md).
const SCROLL_STEP = 60;

window.addEventListener('message', function (e) {
  const m = e.data;
  if (!m || m.mfd !== true) return;
  if (m.type === 'sqd-state') applySquad(m.data);
  else if (m.type === 'stat-state-push') applyStat(m.data);
  else if (m.action === 'cursor-focus') cursor.setFocus(!!m.on, window.innerWidth / 2, window.innerHeight / 2);
  else if (m.action === 'cursor') cursor.setVector(m.x, m.y);
  else if (m.action === 'cursor-select') cursor.select();
  else if (m.action === 'zoom-in') panelEl.scrollBy({ top: SCROLL_STEP });
  else if (m.action === 'zoom-out') panelEl.scrollBy({ top: -SCROLL_STEP });
});
