// WPN page — a pure reactive renderer driven by the shell over postMessage. Two layout
// profiles share this one file:
//   compact : split-pane / half-height. Weapons in 4 corners (L1,L2,R1,R2), no weapon image.
//             Positioned by the forwarded slotYs (vertical centres). The default.
//   full    : single full-screen iframe. Weapons as one left column spanning each line-select
//             key (slot top+height forwarded as `slots`), with a big selected-weapon image on
//             the right ~45% (geometry forwarded as `iconTop`/`iconHeight`). Enabled by
//             layout:'full' in the wpn-layout message (adds body.full).
// See wpn.html for the message contract (wpn / wpn-layout / cm / orient).

// ── DOM refs ───────────────────────────────────────────────────────────────────────
const wpnPanel    = document.getElementById('wpn-panel');
const cmPanel     = document.getElementById('cm-panel');
const cmFlaresTitle = document.getElementById('cm-flares-title');
const cmJammerTitle = document.getElementById('cm-jammer-title');
const cmFlaresVal   = document.getElementById('cm-flares-val');
const cmJammerVal   = document.getElementById('cm-jammer-val');
const cmFlaresIcon  = document.getElementById('cm-flares-icon');
const cmBarFill     = document.getElementById('cm-bar-fill');
const cmFlaresFill  = document.getElementById('cm-flares-fill');
const flareDots     = Array.prototype.slice.call(document.querySelectorAll('.flare-dot'));
const pageInd       = document.getElementById('page-ind');
const wpSelIconWrap = document.getElementById('wp-sel-icon-wrap');
const wpSelIconImg  = document.getElementById('wp-sel-icon');
const wpnSafe        = document.getElementById('wpn-safe');

// ── State ──────────────────────────────────────────────────────────────────────────
// wpnData.items is already the shell-sliced page; this page never paginates.
// compact: slotYs[i] = pane-local vertical centre, fill order L1,L2,R1,R2; side(i)='left' i<2.
// full:    fullSlots[i] = {top,height} of weapon slot i down the left column (L1..L5);
//          iconArea = {top,height} of the right-half weapon-image box.
// cmBand = {top,height} of the first key band (both profiles).
// hasLoadout: true whenever the AIRCRAFT has weapons at all — NOT the same as items.length, since a
// split-pane page can legitimately show zero weapon rows while a real loadout still exists (a
// controls-only ARM/SAFE/A-A/A-G page, docs/radar-master-arms.md). The shell sends this explicitly
// in split mode; full view/F-35 never paginate weapons away from every page, so they don't need to —
// see the 'wpn' handler below for the fallback.
let wpnData = { items: [], selWeapon: null, softGun: null, softRel: null, masterArmsOn: true, hasLoadout: false };
let cmData  = { flares: -1, flaresMax: -1, ewKJ: -1, ewKJMax: -1, cmCat: 0 };
let layout  = 'compact';
let slotYs  = null;
let sides   = null;          // compact: per-row side class forwarded by the shell (H = L,L,R,R; V = one side)
let fullSlots = null;
let iconArea  = null;
let cmBand  = null;
let listSide = null;         // in V_SPLIT: the side the single-column list sits on ('left'/'right'); null otherwise
const isVsplit = function() { return listSide != null; };
let wpnKey  = '';            // layout + names; rebuild rows when either changes
let wpnItemEls  = [];
let wpSelIconKey = null;     // last weapon name pushed to the image src

const isFull = function() { return layout === 'full'; };
// The full profile in a pane too narrow for the name column beside the weapon image (a
// quarter-width F-35 portal): body.stacked drops the image and stacks the CM readouts (wpn.css).
const narrowMq = window.matchMedia('(max-width: 400px)');
function isStacked() { return isFull() && narrowMq.matches; }
// The full profile with weapon rows too short for a name over its gauge and count: body.rows puts
// each weapon on one line with the gauge under it, and flares and jammer on one line (wpn.css).
// The limit is what the taller of the normal rows needs, stacked's with a two-line name.
const ROW_MIN = 94;
function isRows() {
  const slot = isFull() && fullSlots && fullSlots[0];
  return !!slot && slot.height < ROW_MIN;
}
function applyShape() {
  document.body.classList.toggle('stacked', isStacked());
  document.body.classList.toggle('rows', isRows());
  if (isFull() && fullSlots && fullSlots[0]) wpnPanel.style.setProperty('--row-h', fullSlots[0].height + 'px');
}

// Magazines up to this size draw one pip per round; larger ones (the cannon) draw a fill bar.
// Capacity decides, not the current count, so a row keeps its shape as ammo drains.
const PIP_MAX = 12;

function slotSide(i) { return i < 2 ? 'left' : 'right'; }
// The side a row is drawn on: the shell-forwarded per-row side when present (so V_SPLIT can put
// every row on the pane's own column), else the default 2×2 fill.
function itemSide(i) { return (sides && sides[i]) ? sides[i] : slotSide(i); }
// Compact fallback positions used until the shell forwards real geometry. The weapon keys
// flanking a pane (skipping the top band) sit at ~1/2 and ~5/6 of pane height; L1,L2,R1,R2.
function fallbackY(i) {
  const h = window.innerHeight;
  return h * [0.5, 0.833, 0.5, 0.833][i];
}
function slotY(i) { return (slotYs && typeof slotYs[i] === 'number') ? slotYs[i] : fallbackY(i); }

function applyCmBand() {
  if (cmBand && typeof cmBand.top === 'number') {
    cmPanel.style.top = cmBand.top + 'px';
    cmPanel.style.height = Math.max(0, cmBand.height) + 'px';
    cmPanel.style.transform = 'translateX(-50%)';   // band already gives the vertical extent
    sizeCm();
  }
}

// Position the full-profile weapon-image box over the keys-1..5 span (full view only).
function applyIconArea() {
  if (iconArea && typeof iconArea.top === 'number') {
    wpSelIconWrap.style.top    = iconArea.top + 'px';
    wpSelIconWrap.style.height = Math.max(0, iconArea.height) + 'px';
  }
}

// Size the big readouts + IR icon to the band height so the count/kJ read big and stay
// clustered. Grid rows are auto-sized (no 1fr), so the glyph height is derived from the slot
// directly. Only runs once the band height is known (set by applyCmBand) to avoid a
// font-size/height feedback loop on the auto-height fallback.
function sizeCm() {
  if (isRows()) {   // wpn.css sizes this layout; drop what an earlier one set inline
    cmFlaresVal.style.fontSize = cmJammerVal.style.fontSize = cmBarFill.parentElement.style.width = '';
    return;
  }
  if (!cmPanel.style.height) return;
  // Side by side the columns are `1fr 1px 1fr` with a 14px column-gap; stacked, flares and jammer
  // each take a full-width readout row, and the two rows split what the titles leave of the band
  // (24 = 4px top/bottom padding, three 4px row gaps and the jammer title's 4px margin).
  const stacked = isStacked();
  const colW  = stacked ? cmPanel.clientWidth : Math.max(0, (cmPanel.clientWidth - 1 - 14 * 2) / 2);
  const slotH = cmPanel.getBoundingClientRect().height;
  if (slotH < 4 || colW < 4) return;
  const targetH = stacked
    ? (slotH - cmFlaresTitle.offsetHeight - cmJammerTitle.offsetHeight - 24) / 2
    : slotH * 0.55;
  const iconSize = Math.max(0, Math.min(targetH, colW * 0.5));
  cmFlaresIcon.style.width  = iconSize + 'px';
  cmFlaresIcon.style.height = iconSize + 'px';
  function fitText(el, maxH, maxW) {
    if (maxH < 4 || maxW < 4) return;
    let size = Math.floor(maxH * 0.8);
    el.style.fontSize = size + 'px';
    const w = el.scrollWidth;
    if (w > maxW && w > 0) {
      size = Math.max(8, Math.floor(size * maxW / w));
      el.style.fontSize = size + 'px';
    }
  }
  const flaresUsableW = Math.max(0, colW - iconSize - 10);   // 10 = CSS gap
  fitText(cmFlaresVal, targetH, flaresUsableW);
  // Stacked, the capacitor bar shares the kJ readout's row, so the readout keeps 40% of it free.
  fitText(cmJammerVal, targetH, stacked ? colW * 0.6 : colW);
  // Side by side, the bar sits under the kJ readout at its width so they read as one grouped unit;
  // stacked, it fills the rest of the readout's row.
  cmBarFill.parentElement.style.width = stacked ? '' : Math.ceil(cmJammerVal.getBoundingClientRect().width) + 'px';
}

// Place weapon row i: compact pins its vertical centre to slotY(i); full spans the
// forwarded slot rectangle (top+height) so the row fills its line-select key band.
function positionRow(i, el) {
  if (isFull()) {
    const s = (fullSlots && fullSlots[i]) || null;
    if (s) { el.style.top = s.top + 'px'; el.style.height = Math.max(0, s.height) + 'px'; }
  } else {
    el.style.top = slotY(i) + 'px';
    el.style.height = '';
  }
}

// ── Weapon list renderer ─────────────────────────────────────────────────────────────
function renderWpn() {
  const list = wpnData.items || [];
  wpnPanel.classList.toggle('has-loadout', wpnData.hasLoadout);

  // Rebuild rows when the layout profile, per-row sides, or the name list changes (the side class
  // differs between profiles/orientations, so a flip must rebuild even if the names are identical).
  const key = layout + '|' + (sides ? sides.join(',') : '') + '||' + list.map(function(w) { return w.n; }).join('|');
  if (key !== wpnKey) {
    wpnKey = key;
    wpnItemEls = [];
    wpnPanel.querySelectorAll('.wp-item').forEach(function(el) { el.remove(); });
    list.forEach(function(w, i) {
      const item = document.createElement('div');
      item.className = isFull() ? 'wp-item' : ('wp-item ' + itemSide(i));
      const name = document.createElement('div');
      name.className = 'wp-name';
      name.textContent = w.n;
      item.appendChild(name);
      const ammo = document.createElement('div');
      ammo.className = 'wp-ammo';
      const bar = document.createElement('div');
      bar.className = 'wp-bar';
      const count = document.createElement('div');
      ammo.appendChild(bar);
      ammo.appendChild(count);
      item.appendChild(ammo);
      wpnPanel.appendChild(item);
      wpnItemEls.push({ item: item, bar: bar, count: count });
    });
  }

  for (let i = 0; i < list.length && i < wpnItemEls.length; i++) {
    const w = list[i];
    const el = wpnItemEls[i];
    positionRow(i, el.item);
    el.count.innerHTML = (w.f > 0) ? ('<span>' + w.a + '</span> / ' + w.f) : '';
    renderBar(el.bar, w);
    el.item.classList.toggle('sel',   w.n === wpnData.selWeapon);
    // weapon-keybind soft selections (gun + missile/bomb): outline, suppressed when the entry is
    // the actively selected weapon — the filled box already says it
    el.item.classList.toggle('soft',  w.n !== wpnData.selWeapon &&
                                      (w.n === wpnData.softGun || w.n === wpnData.softRel));
    el.item.classList.toggle('empty', w.f > 0 && w.a === 0);
  }

  renderSelIcon();
  renderMasterArms();
}

// Ammo gauge under a weapon name: a pip per round for small magazines, else a proportional fill.
function renderBar(bar, w) {
  const pips = w.f > 0 && w.f <= PIP_MAX;
  bar.classList.toggle('pips', pips);
  bar.classList.toggle('fill', w.f > PIP_MAX);
  if (pips) {
    while (bar.children.length < w.f) bar.appendChild(document.createElement('span'));
    while (bar.children.length > w.f) bar.lastChild.remove();
    for (let j = 0; j < w.f; j++) bar.children[j].classList.toggle('on', j < w.a);
  } else if (w.f > PIP_MAX) {
    if (bar.children.length !== 1) { bar.textContent = ''; bar.appendChild(document.createElement('span')); }
    bar.firstChild.style.width = Math.max(0, Math.min(100, w.a / w.f * 100)) + '%';
  } else {
    bar.textContent = '';
  }
}

// Master Arm OFF (docs/radar-master-arms.md) — full-screen X + SAFE label. Independent of the
// ARM/SAFE bezel/nav controls (those are shell-owned labels); this is page content, driven by
// the same masterArmsOn field riding the 'wpn' message.
function renderMasterArms() {
  wpnSafe.classList.toggle('show', wpnData.masterArmsOn === false);
}

// Full-profile only: the big image of the selected weapon on the right half. Swaps src only
// when the selection changes; hidden in compact and whenever nothing is selected.
function renderSelIcon() {
  const sel = wpnData.selWeapon;
  // hasLoadout, not items.length — the selected weapon can easily be on a DIFFERENT page than the
  // one currently shown (e.g. a split pane's controls-only ARM/SAFE/A-A/A-G page has no items at
  // all), and the image is keyed off sel directly, not off anything in the current page's items.
  if ((isFull() || isVsplit()) && sel && wpnData.hasLoadout) {
    if (sel !== wpSelIconKey) {
      wpSelIconKey = sel;
      wpSelIconImg.style.visibility = '';
      retryImage(wpSelIconImg, '/weapon?name=' + encodeURIComponent(sel));
    }
    wpSelIconWrap.classList.add('show');
  } else {
    wpSelIconWrap.classList.remove('show');
    wpSelIconKey = null;
  }
}
wpSelIconImg.addEventListener('error', function() { wpSelIconImg.style.visibility = 'hidden'; });
wpSelIconImg.addEventListener('load', function() { wpSelIconImg.style.visibility = ''; });

function repositionRows() {
  for (let i = 0; i < wpnItemEls.length; i++) positionRow(i, wpnItemEls[i].item);
}

// Bottom-right "PAGE x/y" box. Hidden unless the loadout spans more than one page — a
// single-page loadout has nowhere to navigate, so no indicator is shown.
function updatePageInd(page, pages) {
  if (pages > 1) {
    pageInd.textContent = 'PAGE ' + page + '/' + pages;
    pageInd.classList.remove('empty');
  } else {
    pageInd.classList.add('empty');
  }
}

// ── Countermeasures renderer ─────────────────────────────────────────────────────────
function renderCm() {
  cmFlaresVal.textContent = (cmData.flares >= 0) ? cmData.flares : '—';
  if (cmData.ewKJ >= 0) {
    cmJammerVal.innerHTML = '<span>' + Math.round(cmData.ewKJ) + '</span><span>kJ</span>';
  } else {
    cmJammerVal.textContent = '—';
  }

  const pct = (cmData.ewKJMax > 0 && cmData.ewKJ >= 0)
            ? Math.max(0, Math.min(1, cmData.ewKJ / cmData.ewKJMax))
            : 0;
  cmBarFill.style.width = (pct * 100) + '%';
  cmFlaresFill.style.width = (cmData.flaresMax > 0 ? Math.max(0, Math.min(100, cmData.flares / cmData.flaresMax * 100)) : 0) + '%';

  const flaresEmpty = cmData.flaresMax > 0 && cmData.flares === 0;
  const jammerEmpty = cmData.ewKJMax  > 0 && cmData.ewKJ   === 0;
  cmFlaresTitle.classList.toggle('sel',   cmData.cmCat === 1);
  cmFlaresTitle.classList.toggle('empty', flaresEmpty);
  cmFlaresVal  .classList.toggle('empty', flaresEmpty);
  cmFlaresIcon .classList.toggle('empty', flaresEmpty);

  const knowFlares = !flaresEmpty && cmData.flaresMax > 0 && cmData.flares >= 0;
  const spentDots  = knowFlares
    ? Math.floor((cmData.flaresMax - cmData.flares) * flareDots.length / cmData.flaresMax)
    : 0;
  flareDots.forEach(function(d, i) { d.classList.toggle('spent', i < spentDots); });
  cmJammerTitle.classList.toggle('sel',   cmData.cmCat === 2);
  cmJammerTitle.classList.toggle('empty', jammerEmpty);
  cmJammerVal  .classList.toggle('empty', jammerEmpty);

  sizeCm();   // re-fit the readouts now that their text content has changed
}

// ── Shell → page forwarding ────────────────────────────────────────────────────────
window.addEventListener('message', function(e) {
  const m = e.data;
  if (!m || m.mfd !== true) return;
  if (m.type === 'wpn') {
    const items = Array.isArray(m.items) ? m.items : [];
    wpnData = { items: items, selWeapon: m.selWeapon || null,
                softGun: m.softGun || null, softRel: m.softRel || null,
                masterArmsOn: m.masterArmsOn !== false,
                // Full view/F-35 never send hasLoadout (their weapon pagination never empties a
                // page), so falling back to items.length there is exactly the old behavior.
                hasLoadout: typeof m.hasLoadout === 'boolean' ? m.hasLoadout : items.length > 0 };
    updatePageInd(typeof m.page === 'number' ? m.page : 1, typeof m.pages === 'number' ? m.pages : 1);
    renderWpn();
  } else if (m.type === 'wpn-layout') {
    layout = (m.layout === 'full') ? 'full' : 'compact';
    document.body.classList.toggle('full', isFull());
    slotYs    = Array.isArray(m.slotYs) ? m.slotYs : null;
    sides     = Array.isArray(m.sides)  ? m.sides  : null;
    fullSlots = Array.isArray(m.slots)  ? m.slots  : null;
    iconArea  = (typeof m.iconTop === 'number') ? { top: m.iconTop, height: m.iconHeight } : null;
    cmBand    = (typeof m.cmTop  === 'number') ? { top: m.cmTop,  height: m.cmHeight } : null;
    listSide  = (m.listSide === 'left' || m.listSide === 'right') ? m.listSide : null;
    // V_SPLIT shows the weapon image opposite the list (body.vsplit + list-<side>); cleared otherwise.
    document.body.classList.toggle('vsplit', isVsplit());
    document.body.classList.toggle('list-left',  listSide === 'left');
    document.body.classList.toggle('list-right', listSide === 'right');
    applyShape();
    applyCmBand();
    applyIconArea();
    renderWpn();   // re-render: a profile flip changes row classes + the image
  } else if (m.type === 'cm') {
    cmData = {
      flares:    typeof m.flares    === 'number' ? m.flares    : -1,
      flaresMax: typeof m.flaresMax === 'number' ? m.flaresMax : -1,
      ewKJ:      typeof m.ewKJ      === 'number' ? m.ewKJ      : -1,
      ewKJMax:   typeof m.ewKJMax   === 'number' ? m.ewKJMax   : -1,
      cmCat:     m.cmCat || 0,
    };
    renderCm();
  } else if (m.type === 'orient') {
    document.body.classList.toggle('portrait',  m.orientation === 'portrait');
    document.body.classList.toggle('landscape', m.orientation !== 'portrait');
  }
});

window.addEventListener('resize', function() { applyShape(); repositionRows(); applyIconArea(); sizeCm(); });

renderWpn();   // initial empty-state paint
renderCm();
