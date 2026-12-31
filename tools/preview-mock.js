<script>
/* ───────────────────────────────────────────────────────────────────────────
   PREVIEW MOCK — injected into the MAP page by tools/serve_web.py.
   NOT part of the shipped HUD. It stands in for the game + mod so the frontend
   can be previewed in any browser (file://) with no Nuclear Option running:
     • window.EventSource  → a synthetic /stream serving one STATIC frame
     • <img> src for /map, /icon, /weapon → real captured assets if available,
       otherwise inline synthetic art (data URIs)

   Two data sources, in priority order:
     1. A real capture (tools/capture_assets.py while in-game) injected as
        window.__PREVIEW_FRAME__ + window.__PREVIEW_ASSETS__ — real map, icons,
        weapon names/icons, contacts and loadout.
     2. The built-in synthetic fallback below (no game ever required).

   The telemetry is intentionally static — game-served values don't change here.
   Only the genuinely client-side features (zoom, pan, follow) stay interactive.
   ─────────────────────────────────────────────────────────────────────────── */
(function () {
  const CAPTURE = window.__PREVIEW_ASSETS__ || null;   // real game assets, if captured
  const svg = s => 'data:image/svg+xml;base64,' + btoa(s);   // SVGs must stay ASCII for btoa

  // ── Synthetic fallback art (only used when there's no capture) ────────────────
  const MAP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    <rect width="1024" height="1024" fill="#0b1a2a"/>
    <path d="M120,700 Q280,520 420,560 T720,500 Q860,560 900,720 L900,904 L120,904 Z" fill="#1e3a26"/>
    <path d="M140,180 Q320,120 460,200 Q540,250 500,360 Q380,420 240,360 Q120,300 140,180 Z" fill="#23402b"/>
    <circle cx="648" cy="300" r="64" fill="#16304a"/>
    <g stroke="rgba(140,180,140,0.14)" stroke-width="1">
      ${Array.from({ length: 15 }, (_, i) => {
        const p = (i + 1) * 64;
        return `<line x1="${p}" y1="0" x2="${p}" y2="1024"/><line x1="0" y1="${p}" x2="1024" y2="${p}"/>`;
      }).join('')}
    </g>
    <g stroke="#3a5a3a" stroke-width="3"><line x1="430" y1="760" x2="512" y2="700"/></g>
    <text x="20" y="40" fill="rgba(120,160,120,0.5)" font-family="monospace" font-size="22">N</text>
  </svg>`;

  const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><polygon points="12,2 20,21 12,16 4,21" fill="#ffffff"/></svg>`;

  const WEAPON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="96" viewBox="0 0 40 96"><rect x="16" y="12" width="8" height="62" rx="4" fill="#5a7a5a"/><polygon points="20,2 26,16 14,16" fill="#7aa07a"/><polygon points="14,70 8,90 16,82" fill="#5a7a5a"/><polygon points="26,70 32,90 24,82" fill="#5a7a5a"/></svg>`;
  // Stand-in for the game's missile-warning sprite (/icon?type=__missilewarn), only used in
  // preview — live, the mod serves the real GameAssets.missileWarningSprite. A slim white dart
  // (nose up) so the page can tint it to the flash colour and orient it to the missile heading.
  const MISSILE_WARN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="28" viewBox="0 0 20 28"><polygon points="10,1 15,26 10,20 5,26" fill="#ffffff"/></svg>`;

  // 4x4 dot grid for IR flares — mostly lit, one dim
  const CM_FLARES_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${
    Array.from({length:16},(_,i)=>{const x=(i%4)*16+8,y=Math.floor(i/4)*16+8;const dim=i===0;return `<circle cx="${x}" cy="${y}" r="4" fill="${dim?'#1a4a1a':'#39ff14'}"/>`;}).join('')
  }</svg>`;
  // Stylised radar wave for the radar jammer
  const CM_JAMMER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48" viewBox="0 0 64 48"><path d="M8,40 L16,8 L24,40 L32,8 L40,40 L48,8 L56,40" stroke="#39ff14" stroke-width="3" fill="none" stroke-linejoin="round"/></svg>`;

  const MOCK_MAP = svg(MAP_SVG), MOCK_ICON = svg(ICON_SVG), MOCK_WEAPON = svg(WEAPON_SVG);
  const MOCK_MISSILE = svg(MISSILE_WARN_SVG);
  const MOCK_CM = { flares: svg(CM_FLARES_SVG), jammer: svg(CM_JAMMER_SVG) };
  // Zero-byte GIF data URI: the browser parses it, fails to decode, and fires the
  // <img>'s `error` event WITHOUT a network request. Used to mimic a 404 response
  // for assets a real capture doesn't include — same client-side effect (onerror →
  // retry → square fallback) but no console-visible HTTP 404.
  const SILENT_FAIL_IMG = 'data:image/gif;base64,';
  // 1×1 transparent PNG — mirrors the mod's "no icon" sentinel (TelemetryServer.NoIconPng).
  // For icon-less types the game serves this with HTTP 200; the HUD detects the 1×1 size,
  // stops re-requesting, and draws its square fallback. Used here so the preview exercises
  // that same onload path instead of the onerror/retry one.
  const NO_ICON_IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

  // ── Reroute the page's image fetches ─────────────────────────────────────────
  const qp = (v, k) => new URLSearchParams(v.split('?')[1] || '').get(k);
  function rewrite(v) {
    if (typeof v !== 'string') return v;
    // The missile-warning icon is a new reserved key no capture has — always serve the stand-in
    // (both with and without a real capture) so the MAP page's incoming-missile cue renders.
    if (v.indexOf('/icon') === 0 && qp(v, 'type') === '__missilewarn') return MOCK_MISSILE;
    if (CAPTURE) {
      // Real capture: serve the saved asset, or fall through to a silent-error data URI
      // so the page's onerror path still fires (→ square fallback for missing icons),
      // but the browser console doesn't get spammed with 404s against the preview server.
      // The game-side mod retries until the asset exists; in offline preview it never
      // will, but that's fine — the page handles the missing state gracefully.
      if (v.indexOf('/map') === 0)             return CAPTURE['map'] || v;
      if (v.indexOf('/icon') === 0)            return CAPTURE['icon:' + qp(v, 'type')] || NO_ICON_IMG;
      if (v.indexOf('/weapon') === 0)          return CAPTURE['weapon:' + qp(v, 'name')] || SILENT_FAIL_IMG;
      // TGP MJPEG stream — there's no static asset to capture for a live video feed,
      // so silently fail the request. The TGP page's error handler clears .has-feed
      // → the panel shows its "NO LOCK" empty state, matching the game's no-target case.
      if (v.indexOf('/tgp.mjpg') === 0)        return SILENT_FAIL_IMG;
      if (v.indexOf('/cm') === 0)              return CAPTURE['cm:' + qp(v, 'type')] || MOCK_CM[qp(v, 'type')] || v;
      // Same silent-fail trick as /icon and /weapon — captures rarely cover every
      // (aircraft × part) combo, and the AVN page tolerates missing parts (a failed
      // mask just means that part's silhouette doesn't render). Returning the 0-byte
      // data URI keeps the console clean instead of spamming 404s for each part.
      if (v.indexOf('/airframe?') === 0)       return CAPTURE['airframe:' + qp(v, 'type') + '|' + qp(v, 'part')] || SILENT_FAIL_IMG;
      return v;
    }
    // Synthetic fallback.
    if (v.indexOf('/map') === 0)    return MOCK_MAP;
    if (v.indexOf('/icon') === 0)   return MOCK_ICON;
    if (v.indexOf('/weapon') === 0) return MOCK_WEAPON;
    if (v.indexOf('/cm') === 0)     return MOCK_CM[qp(v, 'type')] || v;
    return v;
  }
  const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true, enumerable: true,
    get() { return desc.get.call(this); },
    set(v) { desc.set.call(this, rewrite(v)); },
  });

  // ── Reroute the page's fetch() calls ────────────────────────────────────────
  // The AVN page fetches /airframe-layout via fetch(). With a real capture we serve
  // the inlined JSON from the manifest; without one, we synthesise a tiny layout so
  // the page still has something to render (no silhouette images, just empty rects).
  const origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    const u = typeof input === 'string' ? input : (input && input.url) || '';
    if (u.indexOf('/airframe-layout') === 0) {
      const type = qp(u, 'type');
      const j = (CAPTURE && CAPTURE['airframe-layout:' + type]) || null;
      if (j) return Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }));
      return Promise.resolve(new Response('', { status: 404 }));
    }
    return origFetch(input, init);
  };

  // ── Rewrite CSS mask URLs on the AVN page ──────────────────────────────────
  // The MFD's AVN renderer sets el.style.maskImage = 'url("/airframe?...")' on a
  // *detached* element, then appendChild()s it. CSS resources aren't fetched until
  // the element is in the document, so intercepting attach is the right hook: we
  // rewrite mask URLs synchronously inside appendChild/insertBefore, before the
  // browser ever sees the original /airframe URL.
  // (CSSStyleDeclaration.prototype doesn't expose a maskImage setter we can wrap
  // in Chromium, and a MutationObserver runs too late — the 404 already fired.)
  function rewriteMaskUrlsOn(el) {
    if (!el || el.nodeType !== 1) return;
    const parts = el.classList && el.classList.contains('avn-part')
      ? [el]
      : (el.querySelectorAll ? el.querySelectorAll('.avn-part') : []);
    for (const p of parts) {
      for (const prop of ['maskImage', 'webkitMaskImage']) {
        const v = p.style[prop];
        if (!v || v.indexOf('/airframe') === -1) continue;
        const rewritten = v.replace(/url\(["']?([^)"']+)["']?\)/g, function(m, u) {
          return 'url("' + rewrite(u) + '")';
        });
        if (rewritten !== v) p.style[prop] = rewritten;
      }
    }
  }
  const origAppendChild  = Node.prototype.appendChild;
  const origInsertBefore = Node.prototype.insertBefore;
  Node.prototype.appendChild = function(node) {
    rewriteMaskUrlsOn(node);
    return origAppendChild.call(this, node);
  };
  Node.prototype.insertBefore = function(node, ref) {
    rewriteMaskUrlsOn(node);
    return origInsertBefore.call(this, node, ref);
  };

  // ── Static telemetry frame ───────────────────────────────────────────────────
  // Prefer a real captured frame; otherwise this hand-written synthetic one.
  const DEFAULT_FRAME = {
    name: 'FS-12 Revoker',
    colors: { n: '#9aa0a6', f: '#39ff14', e: '#ff4040' },
    map: { valid: true, w: 100000, h: 100000, ox: 50000, oy: 50000 },
    mapName: 'PREVIEW ISLAND', mission: 'Frontline Patrol — MOCK DATA',
    world: { x: -3000, y: 2500, z: 2000 },
    tas: 248, agl: 2500, hdg: 45,
    // ADI/HSI instruments (docs/adi-hsi-pages.md): a climbing right turn.
    att: { pitch: 5, roll: 25, vs: 12, g: 1.1, aoa: 2.8, beta: 0.5, mach: 0.75, turn: 1.1 },
    // AVN status tiles: a mix so the preview exercises on/off — gear down (red), radar emitting +
    // engine + flight-assist + nav-lights on (green), guns/turret/nvg off (gray).
    gear: 'down', radar: true, guns: false,
    ign: true, assist: true, turret: false, nvg: false, navlt: true,
    // AVN failure annunciators. A deliberate mix of the per-aircraft wordings the game emits, so
    // the preview exercises side parsing (L→left col, R→right col) and the centre stack for a
    // side-less failure. avn-failure-policy normalizes these to "L ENG FIRE" / "R ENG FAIL" / etc.
    failures: ['ENGINE FIRE L', 'RIGHT ENGINE FAIL', 'MAIN ROTOR DAMAGE'],
    flares: 60, flaresMax: 64, ewKJ: 820, ewKJMax: 1000, cmCat: 1,
    fuel: 0.23, thr: 1.0, hasAb: true, abStart: 0.8,   // fuel in the caution band (AVN: <=0.25); throttle pinned at 100% so the AB zone (red fill segment + AB tag) is always exercised
    heat: 0.62,   // AVN's HEAT gauge — mid-range so the preview isn't pinned at empty or full
    heatColor: '#ffaa00',   // stand-in for TelemetryReader.GetHeatColor's redGreenGradient sample (real plugin only, not reproducible here without the game's Gradient asset)
    rpm: 0.88,    // AVN's RPM gauge — high-but-not-pinned, like a jet cruising near max continuous
    // ENG page (docs/eng-page.md): a twin with a damaged left engine and a leaking wing tank, so the
    // preview exercises the FAULT card, the mirrored right card and the LEAK flag.
    eng: {
      fuelKg: 1173, fuelCapKg: 5100, burn: 41 / 60, gs: 780 / 3.6,
      engines: [
        { x: -1.2, rpm: 0.58, thr: 31000, thrMax: 79000, pwr: -1, pwrMax: -1, hp: 0.38, st: 1 },
        { x: 1.2, rpm: 0.91, thr: 64000, thrMax: 79000, pwr: -1, pwrMax: -1, hp: 1, st: 0 },
      ],
      tanks: [
        { n: 'wing_L', x: -3, kg: 110, cap: 850, leak: true, fire: false },
        { n: 'fuselage_F', x: 0, kg: 520, cap: 1800, leak: false, fire: false },
        { n: 'fuselage_A', x: 0.1, kg: 433, cap: 1600, leak: false, fire: false },
        { n: 'wing_R', x: 3, kg: 110, cap: 850, leak: false, fire: false },
      ],
    },
    // softGun: a weapon-keybind soft selection (outlined on the WPN page). selWeapon/softRel are set
    // below, after the loadout padding (PREVIEW_SEL_WEAPON), so they apply to a capture too.
    iconOrient: true, iconScale: 1.1, softGun: 'AIM-9X',
    masterArmsOn: true,   // docs/radar-master-arms.md — flip to false in devtools to preview SAFE
    // combatMode is set below with the selected weapon (PREVIEW_SEL_WEAPON).
    loadout: [
      { n: 'AIM-9X',   a: 2, f: 2 },
      { n: 'AIM-120D', a: 4, f: 6 },
      { n: 'GBU-12',   a: 0, f: 2 },
    ],
    // Radar-jamming preview (docs comment on UnitInfo.Jammed): id 203 shows jm+jb resolving to
    // another contact (a line to the SAM, id 205); id 204 shows jm with an unresolved jb (888 —
    // no such contact), exercising the icon-only fallback with no line.
    playerId: 999, pjm: true, pjb: 205,   // player jammed by the SAM too
    // MAP CFG's "SHOW PLAYER NAMES" toggle (docs comment on UnitInfo.PilotName): id 202 (friendly)
    // and id 203 (enemy) carry a `pn` so the preview exercises the label on both factions; the rest
    // are left AI-flown (no pn) to also exercise the no-label case.
    // MAP's hover detail line (docs comment on UnitInfo.HasDetail): id 202/203 carry hd+sp+al so the
    // preview exercises HDG/SPD/ALT on a hover for both factions; id 204 is `st` (stale) with no hd,
    // so its hover exercises the omitted-line case, same as a non-aircraft contact — map.js shows no
    // detail line at all rather than a TGP-style dash placeholder. 201/205/206 are non-aircraft
    // (Airbase/SAM/Vessel), exercising the same omitted-line case for a different reason (never
    // eligible in the first place, not merely stale).
    showPlayerNames: true,
    // MAP CFG's "CALLSIGN COLORS" toggle (docs/map-callsign-colors.md); the grouped contacts are
    // added below against the active frame's ownship.
    callsignColors: true,
    contacts: [
      { id: 201, t: 'Airbase', f: 1, x: -8000,  z: 12000,  h: 0,   o: false, s: 1 },
      { id: 202, t: 'F18',     f: 1, x: 3000,   z: 4000,   h: 60,  o: true,  s: 1, pn: 'TALON 1-2', psn: 'Roke', hd: true, sp: '420 kt', al: '12,500 ft' },
      { id: 203, t: 'Su57',    f: 2, x: 16000,  z: -9000,  h: 220, o: true,  s: 1, jm: true, jb: 205, pn: 'Ivanov', hd: true, sp: '390 kt', al: '9,800 ft' },
      { id: 204, t: 'Su57',    f: 2, x: 19000,  z: -6000,  h: 205, o: true,  s: 1, jm: true, jb: 888, st: true },
      { id: 205, t: 'SAM',     f: 2, x: -2000,  z: -15000, h: 0,   o: false, s: 1 },
      { id: 206, t: 'Vessel',  f: 0, x: -14000, z: -4000,  h: 0,   o: false, s: 1 },
    ],
    // 12 mock target locks — the MFD's TGT page lists them under its filters (it scrolls, so
    // all 12 show). `f` matches the contact faction code (0 = neutral, 1 = friendly,
    // 2 = enemy) and drives the row colour.
    // A couple flagged dl:true (docs/tgt-datalink-cancel.md) and one st:true (docs/tgt-stale-lock.md,
    // implies dl) so the harness exercises the SRC column + the DATALINK/STALE buttons'
    // filter/deselect without needing the game.
    // Three carry a `tti` (seconds, docs/hud-tti-estimate.md) so the harness exercises TGT's own
    // per-row TTI readout without needing a live shot — telemetry-source.js only ever sets this
    // from lockedTargetTti, but the harness's own `d.targets` override path (see there) passes
    // these objects straight through, so setting it here directly is enough for a screenshot.
    // hd/sp/al/h (issue #88, DETAILED flight-data columns): only the two aircraft carry them — real
    // HasDetail is Aircraft/Missile-only, so every ground/sea/building/stale row below correctly has
    // none and renders "—" in SPD/ALT/HDG once DETAILED is toggled on. id 109 is a grounded aircraft
    // (0 kt, low alt) — HasDetail doesn't care whether it's airborne, only its unit class + staleness,
    // so this exercises that distinction from the ground-vehicle rows around it.
    targets: [
      { id: 101, n: 'HLT Flatbed',   g: 'Kg53', r: 8.4,  f: 2, tti: 7.6, wpn: 'AGM-48' },
      { id: 102, n: 'BMP-2',         g: 'Kh54', r: 9.1,  f: 2, dl: true },
      { id: 103, n: 'F-18',          g: 'Kh55', r: 9.6,  f: 1, hd: true, sp: '310 kt', al: '2,000 ft', h: 95 },
      { id: 104, n: 'ZSU-23-4',      g: 'Lh55', r: 10.3, f: 2 },
      { id: 105, n: 'Vessel',        g: 'Lh56', r: 11.0, f: 0 },
      { id: 106, n: 'SA-15 Tor',     g: 'Lj57', r: 12.4, f: 2, dl: true, st: true },
      { id: 107, n: 'Airbase',       g: 'Lj58', r: 12.9, f: 1 },
      { id: 108, n: 'Truck',         g: 'Mj58', r: 13.5, f: 0, tti: 62, wpn: 'AGM-48' },
      { id: 109, n: 'Su-25 (gnd)',   g: 'Mj59', r: 14.2, f: 2, hd: true, sp: '0 kt', al: '450 ft', h: 180 },
      { id: 110, n: 'Pantsir-S1',    g: 'Mk59', r: 15.0, f: 2, tti: 125, wpn: 'AGM-68' },
      { id: 111, n: 'KamAZ Fuel',    g: 'Mk60', r: 16.1, f: 2 },
      { id: 112, n: 'Radar Mast',    g: 'Nk60', r: 17.3, f: 2 },
    ],
    // TGT filter panel — mirrors the game's TargetListSelector so the TGT page renders real toggle
    // states in preview. A couple flipped off to show the on/off styling; names + order match the
    // in-game panel (vehicle names double as /tgt-icon keys).
    tgt: {
      present: true, laser: false, hud: false,
      faction:  [{ n: 'FRIENDLY', on: false }, { n: 'ENEMY', on: true }],
      category: [{ n: 'AIR', on: true }, { n: 'MSL', on: true }, { n: 'GND', on: true },
                 { n: 'BLD', on: false }, { n: 'SHP', on: true }],
      vehicle:  [{ n: 'TRUCK', on: true }, { n: 'UGV', on: true }, { n: 'LCV', on: true },
                 { n: 'AFV', on: true }, { n: 'MBT', on: true }, { n: 'ART', on: false },
                 { n: 'AAA', on: true }, { n: 'IR_SAM', on: true }, { n: 'R_SAM', on: true },
                 { n: 'RDR', on: true }],
      // TGT filter presets (issue #78) — static, like every other field above: the write side
      // (tgt-preset.* commands) has no client-side mock, so this label won't move in the harness;
      // see serve_web.py's TGT_PRESETS comment.
      preset: { index: 1, name: '' },
    },
    // BDF faction-forces panel (docs/bdf-page.md) — mirrors the numbers from the reference
    // screenshot (BOSCALI) so the preview matches it 1:1. Ship-type icons come from /bdf-icon
    // (mocked below to a placeholder glyph); aircraft icons reuse the generic /icon mock.
    bdf: {
      present: true, faction: 'BOSCALI', funds: -13.1, score: 34.4, warheads: 0,
      ships: [{ n: 'CV', c: 0 }, { n: 'LHA', c: 0 }, { n: 'LFD', c: 0 }, { n: 'DDG', c: 0 },
              { n: 'FFG', c: 0 }, { n: 'FFL', c: 0 }, { n: 'LC', c: 0 }],
      buildings: [{ n: 'CIV', c: 0 }, { n: 'FAC', c: 0 }, { n: 'RDR', c: 1 }, { n: 'DEP', c: 0 },
                  { n: 'HGR', c: 6 }, { n: 'DEF', c: 0 }, { n: 'AMMO', c: 1 }],
      vehicles: [{ n: 'TRUCK', c: 6 }, { n: 'UGV', c: 0 }, { n: 'LCV', c: 0 }, { n: 'AFV', c: 0 },
                 { n: 'MBT', c: 0 }, { n: 'ART', c: 0 }, { n: 'AAA', c: 0 }, { n: 'IR_SAM', c: 0 },
                 { n: 'R_SAM', c: 0 }, { n: 'RDR', c: 0 }],
      aircraft: [{ n: 'AH-Mk1', c: 0 }, { n: 'F/A-26B', c: 1 }, { n: 'EA-1', c: 0 }, { n: 'A-8', c: 1 },
                 { n: 'AV-42C', c: 0 }, { n: 'F-45A', c: 0 }, { n: 'F-22', c: 0 }, { n: 'FA-45E', c: 0 },
                 { n: 'F-16', c: 0 }, { n: 'F-18', c: 0 }, { n: 'Su-57', c: 0 }, { n: 'AWACS', c: 0 },
                 { n: 'T-55', c: 0 }, { n: 'C-101', c: 0 }, { n: 'AV-A', c: 0 }, { n: 'B-1', c: 0 }],
    },
    // PAL — the same panel, always PRIMEVA instead of BOSCALI (docs/bdf-page.md), mirroring a
    // reference screenshot of the game's Primeva side 1:1. Shares /bdf-icon with bdf's ship-type
    // icons and both factions' logos (mocked below to a placeholder glyph, keyed by faction name).
    pal: {
      present: true, faction: 'PRIMEVA', funds: 0, score: 0, warheads: 0,
      ships: [{ n: 'CV', c: 0 }, { n: 'LHA', c: 0 }, { n: 'LFD', c: 0 }, { n: 'DDG', c: 0 },
              { n: 'FFG', c: 0 }, { n: 'FFL', c: 0 }, { n: 'LC', c: 0 }],
      buildings: [{ n: 'CIV', c: 1 }, { n: 'FAC', c: 0 }, { n: 'RDR', c: 0 }, { n: 'DEP', c: 0 },
                  { n: 'HGR', c: 8 }, { n: 'DEF', c: 0 }, { n: 'AMMO', c: 3 }],
      vehicles: [{ n: 'TRUCK', c: 7 }, { n: 'UGV', c: 0 }, { n: 'LCV', c: 0 }, { n: 'AFV', c: 0 },
                 { n: 'MBT', c: 0 }, { n: 'ART', c: 0 }, { n: 'AAA', c: 0 }, { n: 'IR_SAM', c: 0 },
                 { n: 'R_SAM', c: 0 }, { n: 'RDR', c: 0 }],
      aircraft: [{ n: 'AH-Mk1', c: 2 }, { n: 'F/A-26B', c: 0 }, { n: 'EA-1', c: 0 }, { n: 'A-8', c: 0 },
                 { n: 'AV-42C', c: 0 }, { n: 'F-45A', c: 0 }, { n: 'F-22', c: 0 }, { n: 'FA-45E', c: 0 },
                 { n: 'F-16', c: 0 }, { n: 'F-18', c: 0 }, { n: 'Su-57', c: 0 }, { n: 'AWACS', c: 0 },
                 { n: 'T-55', c: 0 }, { n: 'C-101', c: 0 }, { n: 'AV-A', c: 0 }, { n: 'B-1', c: 0 }],
    },
    // Mission block as multiplayer sends it: no MIS panel, only what the F-35 strip shows
    // (nuclear level, the player's own money in millions).
    mis: { present: false, level: 1, funds: 42.5 },
    // Radar-warning emitters (rwr) aren't listed here as fixed world positions — they're
    // synthesised below against the ACTIVE frame's ownship, so they sit at the intended
    // bearings whether this synthetic frame or a real capture (different ownship) is in use.
  };
  // Prefer the captured frame when present, but layer DEFAULT_FRAME on top for any field the
  // capture doesn't carry (e.g. older captures predating the `targets` list).
  const FRAME = window.__PREVIEW_FRAME__
    ? Object.assign({}, DEFAULT_FRAME, window.__PREVIEW_FRAME__,
        { targets: window.__PREVIEW_FRAME__.targets || DEFAULT_FRAME.targets })
    : DEFAULT_FRAME;
  // TGP shows its feed (the captured still, or serve_web.py's TGP_SVG) instead of NO LOCK — set
  // after the merge because a capture taken without a lock carries tgpActive:false.
  FRAME.tgpActive = true;
  // Per field, not the whole block: a capture's `mis` may lack the player's own money.
  FRAME.mis = Object.assign({}, DEFAULT_FRAME.mis, FRAME.mis);

  // One nuclear exclusion zone (MAP's orange ring, FactionHQ.GetExclusionZones) placed off the
  // active frame's ownship so it lands on-screen for any capture: {id,x,z,r}, metres.
  if (!Array.isArray(FRAME.xz)) {
    const ow = FRAME.world || { x: 0, z: 0 };
    FRAME.xz = [{ id: 900, x: ow.x + 9000, z: ow.z + 6000, r: 5200 }];
  }

  // Callsign-group contacts (u.cg, docs/map-callsign-colors.md), placed off the active frame's
  // ownship so they land on-screen for any capture: one in the viewer's flight (gold), one in the
  // package (blue), a plain squadmate (teal), a squadmate also in the flight (flight wins) and a
  // squadmate in the package (squad wins). Pushed after the ex marking below, so none is dimmed.
  const CG_ROWS = [
    { id: 9101, dx: 4000,  dz: 3000,  h: 60,  pn: 'PHANTOM 1-2', cg: 2 },
    { id: 9102, dx: 6000,  dz: -1000, h: 90,  pn: 'PHANTOM 2-1', cg: 1 },
    { id: 9103, dx: 2000,  dz: 6000,  h: 30,  pn: 'VIPER 3-1',   sq: true },
    { id: 9104, dx: -2000, dz: 4000,  h: 45,  pn: 'PHANTOM 1-3', sq: true, cg: 2 },
    { id: 9105, dx: 8000,  dz: 4000,  h: 120, pn: 'PHANTOM 3-1', sq: true, cg: 1 },
  ];

  // TGT-filtered contacts (u.ex — MAP dims them like the game's own map): mark every third
  // non-targeted contact so the dimmed look shows in any capture that doesn't carry the flag.
  if (Array.isArray(FRAME.contacts) && !FRAME.contacts.some(u => u.ex)) {
    FRAME.contacts.forEach((u, i) => { if (!u.tg && i % 3 === 0) u.ex = 1; });
  }
  if (Array.isArray(FRAME.contacts) && !FRAME.contacts.some(u => u.cg)) {
    const ow = FRAME.world || { x: 0, z: 0 };
    CG_ROWS.forEach(r => FRAME.contacts.push({ id: r.id, t: 'F18', f: 1, x: ow.x + r.dx, z: ow.z + r.dz,
      h: r.h, o: true, s: 1, pn: r.pn, sq: r.sq, cg: r.cg }));
  }

  // TGT column sort (TargetSort.cs mirror): serve_web.py holds the tgt.sort state and hands it back
  // on /__preview-push; the plugin sorts lockedTargetIds, but the mock ships its rows as
  // FRAME.targets, so re-sort those directly. Same rules: stable (ties keep lock order), NAME
  // case-insensitive, SRC alphabetical by label, unknown RNG last in either direction.
  const TGT_LOCK_ORDER = Array.isArray(FRAME.targets) ? FRAME.targets.slice() : [];
  function applyTgtSort(s) {
    if (!s || (FRAME.tgtSort === s.key && FRAME.tgtSortDir === s.dir)) return;
    FRAME.tgtSort = s.key; FRAME.tgtSortDir = s.dir;
    const src = t => t.st ? 'STALE' : t.dl ? 'DATALINK' : 'SENSOR';
    const val = { n: t => (t.n || '').toLowerCase(), src: src, r: t => t.r }[s.key];
    FRAME.targets = !val ? TGT_LOCK_ORDER.slice() : TGT_LOCK_ORDER.slice().sort((a, b) => {
      const x = val(a), y = val(b);
      if (s.key === 'r') {
        const fx = Number.isFinite(x), fy = Number.isFinite(y);
        if (fx !== fy) return fx ? -1 : 1;
        if (!fx) return 0;
        return (x - y) * s.dir;
      }
      return (x < y ? -1 : x > y ? 1 : 0) * s.dir;
    });
  }

  // RWR/RDR: prefer a real capture's own contacts when it has any (tools/capture_screenshots.py's
  // whole point is documenting real per-mission state, and a real capture with an empty scope is
  // itself real information, not a gap to paper over). The curated synthetic scenario further down
  // only fires when the frame has none — no capture loaded at all, or a capture taken at a moment
  // with nothing on radar/RWR — same "real data wins if present" rule `targets` above already
  // follows. Nothing to do here now; FRAME.rwr/.rdr are left exactly as the capture set them, and
  // the `if (!FRAME.rdr || !FRAME.rdr.present || ...)` / `if (!Array.isArray(FRAME.rwr) ||
  // !FRAME.rwr.length)` checks below decide from there.

  // Preview-only: pad the loadout to 6 weapons so the WPN page paginates in both layouts —
  // full view (5 per page → 5 + 1) and the split pane (WPN_SPLIT_MAX=4 → 4 + 2). These
  // synthetic rows have no captured weapon icon, so the single-pane selected-weapon image
  // silently falls back; split mode shows no image anyway. One row is left depleted (a:0)
  // to exercise the empty/red treatment.
  const PREVIEW_EXTRA_WEAPONS = [
    { n: 'AGR-24 Kingpin', a: 6, f: 6 },
    { n: 'AGM-68',         a: 0, f: 2 },
    { n: 'GBU-12 Paveway', a: 4, f: 4 },
  ];
  if (Array.isArray(FRAME.loadout)) {
    for (const w of PREVIEW_EXTRA_WEAPONS) {
      if (FRAME.loadout.length >= 6) break;
      if (!FRAME.loadout.some(x => x.n === w.n)) FRAME.loadout.push(w);
    }
  }

  // The selected weapon (WPN's filled box, the F-35 strip's WPN MODES), over a capture's own too,
  // and added to the loadout if the padding above didn't reach it — a selection is always one of
  // its rows. softRel matches it, so a soft pick equal to the selection is shown NOT outlined;
  // softGun (a different weapon) shows the outline. The selection must be a weapon the captures
  // carry a `weapon:` sprite for, or WPN's selected-weapon image is the /weapon placeholder; the
  // 30mm Rotary Cannon is one, and its row is added here (at a captured count) when the frame has
  // none. The gun fires in either combat mode, so mode is ALL (docs/radar-master-arms.md —
  // 'all' | 'aa' | 'ag').
  const PREVIEW_SEL_WEAPON = { n: '30mm Rotary Cannon', a: 591, f: 750 };
  if (!Array.isArray(FRAME.loadout)) FRAME.loadout = [];
  if (!FRAME.loadout.some(x => x.n === PREVIEW_SEL_WEAPON.n)) FRAME.loadout.push(PREVIEW_SEL_WEAPON);
  FRAME.selWeapon = FRAME.softRel = PREVIEW_SEL_WEAPON.n;
  FRAME.combatMode = 'all';

  // AFM pylon markers + their boxes: one pylon in each state (armed / exhausted / empty) with the
  // mounted weapon's name. The marker names are the SAH-46 Chicane capture's frontal layout; a
  // frame for another aircraft matches none of them, so its markers keep their default colour.
  // Replaces a capture's own pylons when none carries a weapon name (`w`).
  if (!Array.isArray(FRAME.pylons) || !FRAME.pylons.some(p => p.w)) FRAME.pylons = [
    { n: 'hardpoint_TipR',   s: 'exhausted', w: 'MMR-S3' },
    { n: 'hardpoint_PylonR', s: 'armed',     w: 'AGR-18 Lynchpin' },
    { n: 'hardpoint_BayR',   s: 'armed',     w: 'ATP-1' },
    { n: 'hardpoint_Gun',    s: 'armed',     w: '30mm Rotary Cannon' },
    { n: 'hardpoint_BayL',   s: 'armed',     w: 'ATP-1' },
    { n: 'hardpoint_PylonL', s: 'armed',     w: 'AGR-18 Lynchpin' },
    { n: 'hardpoint_TipL',   s: 'empty',     w: '' },
  ];

  // Synthetic radar emitters for the RWR page, authored as design intent (bearing relative to
  // the nose + signal power) and converted to world x,z against the active frame's ownship —
  // so they land at the intended bearings/ranges whether the frame is the synthetic one above
  // or a real capture (which carries a different world/hdg). This also round-trips the real
  // wire shape: we emit x,z + tr/pw, and ClientPage converts it right back to az + radius.
  // Only applied when the capture didn't already supply a non-empty FRAME.rwr, per the "real
  // data wins if present" rule above.
  const SYNTH_RWR = [
    { az: 28,  pw: 0.66, tr: 2, n: 'SA-10',  k: 1, period: 2.4 },   // lock,   close, ground-SAM
    { az: 104, pw: 0.40, tr: 1, n: 'SA-11',  k: 1, period: 1.6 },   // track,  mid
    { az: 312, pw: 0.14, tr: 0, n: 'EWR',    k: 1, period: 4.0 },   // search, far, slow sweep
    { az: 200, pw: 0.28, tr: 0, n: 'MIG-29', k: 2, period: 3.0 },   // search, mid-far, air
  ];
  const RWR_TTL = [1, 2, 4];   // per-tier ping lifetime (matches the backend decay)
  if (!Array.isArray(FRAME.rwr) || !FRAME.rwr.length) {
    const ow = FRAME.world || { x: 0, z: 0 }, hdg = FRAME.hdg || 0;
    FRAME.rwr = SYNTH_RWR.map(c => {
      const rng = 8000 + (1 - c.pw) * 38000;            // closer (higher power) = shorter range
      const ab = (c.az + hdg) * Math.PI / 180;
      return { x: Math.round(ow.x + Math.sin(ab) * rng), z: Math.round(ow.z + Math.cos(ab) * rng),
               tr: c.tr, pw: c.pw, fr: 1, n: c.n, k: c.k, _p: c.period };
    });
  }
  // Top-level radar-emission flag (telemetry-source.js: radarOn: d.radar === true) drives FCR's
  // antenna-sweep caret (rdr.js render(), rdr.css #rdr-sweep.on) — distinct from FRAME.rdr.present
  // above (has-a-radar vs. actively-emitting-right-now). A boolean has no "empty" state to defer
  // to the way an array does, so unlike SYNTH_RDR/SYNTH_RWR below there's nothing to gate this on:
  // force it on so the sweep always animates in this harness, regardless of whether the loaded
  // capture happened to record a moment with the radar off.
  FRAME.radar = true;
  // Synthetic RDR block for the radar page (docs/rdr-page.md): air contacts the own radar
  // "detects", authored as nose-relative bearing (az), range fraction (rf), travel heading
  // relative to nose (rh, for the velocity stub) and lock flag (tg), converted to the plugin's
  // wire shape (world x,z + world hdg + present/range/cone). Only applied when the capture didn't
  // already supply a present, non-empty FRAME.rdr, per the "real data wins if present" rule above
  // — this also covers a capture whose `rdr` field exists but is empty (radar off/absent at the
  // moment it was captured), which must fall back the same as no field at all, not shadow the
  // curated scenario with nothing to show.
  const SYNTH_RDR = [
    { az: -20, rf: 0.35, rh: 190, tg: 1, rd: 1, dl: 1, n: 'FS-20 Vortex', alt: 5500 },   // locked, both
    { az:  25, rf: 0.52, rh: 205, tg: 1, rd: 1, dl: 0, n: 'KR-67 Ifrit',  alt: 7200 },   // locked, radar-only
    { az: -46, rf: 0.70, rh:  15, tg: 0, rd: 1, dl: 0, n: 'SFB-81',       alt: 9100 },   // radar-only (red)
    { az:  10, rf: 0.86, rh: 335, tg: 0, rd: 0, dl: 1, n: 'EW-25 Medusa', alt: 10500 },  // datalink-only (purple)
    { az:  40, rf: 0.60, rh: 100, tg: 0, rd: 1, dl: 1, n: 'AB-4 Alkyon',  alt: 8200 },   // both, unlocked (red + purple centre)
  ];
  if (!FRAME.rdr || !FRAME.rdr.present || !Array.isArray(FRAME.rdr.items) || !FRAME.rdr.items.length) {
    const ow = FRAME.world || { x: 0, z: 0 }, hdg = FRAME.hdg || 0, range = 74000, cone = 60;
    // metric toggles the corner scale (KM/M) vs default (NM/FT) — flip via window.__PREVIEW_FRAME__
    // = { rdr: { metric: true } } or just window.__RDR_METRIC__ = true before load, for a quick check.
    FRAME.rdr = {
      present: true, range: range, cone: cone, metric: !!window.__RDR_METRIC__,
      // Time.timeSinceLevelLoad stand-in — a fixed sample (not advancing, unlike a real mission
      // clock) is enough to exercise the sweep's phase-lock math (rdr.js syncSweepPhase); the
      // browser's own animation clock free-runs at 1x real time once the delay is set.
      lvlt: 123.456,
      items: SYNTH_RDR.map((c, i) => {
        const ab = (c.az + hdg) * Math.PI / 180, rng = c.rf * range;
        return { id: 9001 + i,
                 x: Math.round(ow.x + Math.sin(ab) * rng), z: Math.round(ow.z + Math.cos(ab) * rng),
                 alt: c.alt, hdg: ((c.rh + hdg) % 360 + 360) % 360, tg: c.tg, rd: c.rd, dl: c.dl, n: c.n };
      }),
      // Synthetic pitbull missile (issue #40) pursuing SYNTH_RDR's first entry (id 9001, "FS-20
      // Vortex") — exercises the blue triangle + dashed target line.
      pb: (() => {
        const ab = (0 + hdg) * Math.PI / 180, rng = 0.15 * range;
        return [{ id: 9101,
                  x: Math.round(ow.x + Math.sin(ab) * rng), z: Math.round(ow.z + Math.cos(ab) * rng),
                  alt: 5800, hdg: ((0 + hdg) % 360 + 360) % 360, tid: 9001 }];
      })()
    };
  }

  // Same "real data wins if present, but an empty/missing list still falls back" rule as
  // RWR/RDR above — no existing capture predates this field with a present-but-empty block yet
  // (HSD is new), but the guard is array-emptiness-aware from the start so a future capture that
  // does carry an empty FRAME.hsd can't silently blank the page.
  if (!FRAME.hsd || !Array.isArray(FRAME.hsd.items) || !FRAME.hsd.items.length) {
    const ow = FRAME.world || { x: 0, z: 0 }, hdg = FRAME.hdg || 0;
    const contacts = [
      { az: -150, rng: 26000, hdg: 20,  tg: 0, rd: 0, dl: 1, n: 'EW-25 Medusa', alt: 9700 },
      { az:  -70, rng: 48000, hdg: 110, tg: 0, rd: 0, dl: 1, n: 'FS-12 Revoker', alt: 7600 },
      { az:   35, rng: 32000, hdg: 260, tg: 1, rd: 0, dl: 1, n: 'KR-67 Ifrit', alt: 6500 },
      { az:   18, rng: 41000, hdg: 205, tg: 0, rd: 1, dl: 0, n: 'SFB-81', alt: 8900 },
      { az:  145, rng: 61000, hdg: 315, tg: 0, rd: 0, dl: 1, st: 1, n: 'AB-4 Alkyon', alt: 8300 },
    ];
    FRAME.hsd = {
      metric: !!window.__RDR_METRIC__,
      items: contacts.map((c, i) => {
        const ab = (c.az + hdg) * Math.PI / 180;
        return { id: 9201 + i,
                 x: Math.round(ow.x + Math.sin(ab) * c.rng), z: Math.round(ow.z + Math.cos(ab) * c.rng),
                 alt: c.alt, hdg: c.hdg, tg: c.tg, rd: c.rd, dl: c.dl, st: c.st, n: c.n };
      })
    };
  }

  // Synthetic incoming missiles for the RWR scope and list. They replace a capture's own `mw` too: a
  // captured missile is frozen in place, so the countdown, reordering and colours would never show.
  // Each closes at _spd m/s on a bearing off the nose and starts over on impact. The four run 7 s apart
  // on a 28 s loop, which keeps a red, an orange and a yellow one in the list at every moment; the
  // fifth is opening, so it has no time to impact. mwTickApproach fills in the frame fields each send.
  const MW_LOOP = 28;
  FRAME.mw = [
    { st: 'ARH',  _az: 38,  _spd: 290, _off: 0, _notch: true },   // the one that draws a notch line
    { st: 'IR',   _az: 215, _spd: 230, _off: 7 },
    { st: 'SARH', _az: 105, _spd: 260, _off: 14 },
    { st: 'ARH',  _az: 268, _spd: 240, _off: 21 },
    { st: 'IR',   _az: 160, _opening: true },
  ];
  function mwTickApproach() {
    const ow = FRAME.world || { x: 0, z: 0 }, hdg = FRAME.hdg || 0, now = performance.now() / 1000;
    const norm = deg => ((deg % 360) + 360) % 360;
    for (const e of FRAME.mw) {
      e.tti = e._opening ? -1 : MW_LOOP - ((now + e._off) % MW_LOOP);
      const rng = e._opening ? 2600 + (now % MW_LOOP) * 40 : e.tti * e._spd;
      const ab = (e._az + hdg) * Math.PI / 180;
      e.r = Math.round(rng);
      e.x = Math.round(ow.x + Math.sin(ab) * rng);
      e.z = Math.round(ow.z + Math.cos(ab) * rng);
      // nb = world notch heading, roughly perpendicular to the bearing; -1 draws no line.
      e.nb = e._notch ? norm(e._az + hdg + 90) : -1;
      // Travel heading (world deg): toward the player when closing, away when opening.
      e.h = norm(e._az + hdg + (e._opening ? 0 : 180));
    }
  }
  // A gentle simulated flight for the ADI/HSI pages (docs/adi-hsi-pages.md): a weaving, climbing
  // and descending turn. Rewrites att, heading, airspeed and altitude each send; position stays
  // put so MAP's picture doesn't drift off its contacts.
  const FLIGHT = { t0: performance.now() / 1000, last: performance.now() / 1000,
                   hdg: FRAME.hdg || 0, tas: FRAME.tas || 220,
                   y: (FRAME.world && FRAME.world.y) || 3000, agl: FRAME.agl || 2500 };
  FLIGHT.y0 = FLIGHT.y;
  function flightTick() {
    const now = performance.now() / 1000, t = now - FLIGHT.t0, dt = Math.min(0.5, now - FLIGHT.last);
    FLIGHT.last = now;
    const rad = Math.PI / 180;
    const roll = 38 * Math.sin(t * 0.22) + 8 * Math.sin(t * 0.9);
    const pitch = 7 * Math.sin(t * 0.17) + 2;
    const tas = FLIGHT.tas + 25 * Math.sin(t * 0.11);
    const turn = 9.81 * Math.tan(roll * rad) / tas / rad;
    const vs = tas * Math.sin(pitch * rad) * 0.6;
    const g = 1 / Math.cos(roll * rad) + 0.1 * Math.sin(t * 1.3);
    FLIGHT.hdg = ((FLIGHT.hdg + turn * dt) % 360 + 360) % 360;
    FLIGHT.y += vs * dt;
    FRAME.hdg = FLIGHT.hdg;
    FRAME.tas = tas;
    if (FRAME.world) FRAME.world.y = FLIGHT.y;
    FRAME.agl = Math.max(0, FLIGHT.agl + (FLIGHT.y - FLIGHT.y0));   // flat terrain under the mock
    FRAME.att = { pitch, roll, vs, g, aoa: 2.5 + (g - 1) * 2.2, beta: 0.25 * Math.sin(t * 0.6),
                  mach: tas / (340 - FLIGHT.y * 0.004), turn };
  }
  // Animate each synthetic emitter's ping freshness (fr): bright on each sweep (every _p
  // seconds), fading to 0 over its tier lifetime — so the preview shows the diamonds "ping"
  // without a live game. A real capture carries its own fr and has no _p marker, so it's left
  // alone. Called each frame send below.
  function rwrTickFreshness() {
    if (!Array.isArray(FRAME.rwr)) return;
    const now = performance.now() / 1000;
    for (const e of FRAME.rwr) {
      if (typeof e._p !== 'number') continue;
      e.fr = Math.max(0, 1 - (now % e._p) / (RWR_TTL[e.tr] || 1));
    }
  }

  // ── Stand-in EventSource: drives the page exactly like the real /stream ───────
  class MockEventSource {
    constructor(url) {
      this.url = url; this.onmessage = null; this.onerror = null; this.onopen = null;
      // No request leaves the browser here, so the URL the client asked for is otherwise
      // unobservable. Park it where the harness can read it — that query string carries the
      // SOI instance id (telemetry-source.js), and "is the cid stable across a reload?" is
      // the one thing about it worth checking without the game.
      window.__PREVIEW_STREAM_URL = url;
      this._listeners = {};
      // The server answers a new connection with the id it filed the client under, echoing the cid
      // the client sent. Same here, so telemetry-source settles on an id in the harness too.
      const cid = decodeURIComponent((/[?&]cid=([^&]*)/.exec(url) || [, ''])[1]);
      // The frame is static except what is re-ticked each send: RWR ping freshness (the diamonds
      // pulse), the missile-warning approach and the simulated flight (ADI/HSI). ~6.7 Hz
      // approximates the real 10 Hz stream (and keeps the page's 2.5 s connection watchdog happy).
      const tick = () => { rwrTickFreshness(); mwTickApproach(); flightTick(); this._send(JSON.stringify(FRAME)); };
      // The MAP cursor rides its own event at a much higher rate than the frame (docs/map-cursor.md).
      // Mirrored here, repeat-suppressed exactly like the server, so the harness exercises the same
      // path the game does rather than a shortcut that would hide an ordering bug.
      let lastCursor = '';
      const cursorTick = () => {
        const c = JSON.stringify({ x: FRAME.cursorX, y: FRAME.cursorY,
                                   selSeq: FRAME.cursorSelSeq, act: FRAME.mapAct, actSeq: FRAME.mapActSeq,
                                   held: !!FRAME.cursorSelHeld });
        if (c === lastCursor) return;
        lastCursor = c;
        this._fire('cursor', c);
      };
      // Server-owned state (docs/sse-push-refactor.md) is change-gated in the real plugin. The
      // preview server exposes hashes plus only changed payloads so this synthetic stream can do
      // the same with one small request instead of polling every REST endpoint independently.
      // ponytail: 1.5s, not faster — serve_web.py opens a fresh TCP connection
      // per fetch() with no keep-alive, and each one sits in TIME_WAIT for ~2 minutes afterward on
      // Windows; a tighter interval across a long testing session exhausts the local ephemeral port
      // range (ERR_NO_BUFFER_SPACE) even though the real plugin's persistent SSE connection has no
      // such cost at all. Upgrade path if this still isn't gentle enough: add real keep-alive.
      let pushHashes = {};
      const pushTick = () => {
        // cid: the poll doubles as this screen's connection, for the `screens` event.
        const query = new URLSearchParams(Object.assign({ cid }, pushHashes)).toString();
        fetch('/__preview-push' + '?' + query, { cache: 'no-store' })
          .then(r => r.ok ? r.json() : null).then(result => {
            if (!result) return;
            pushHashes = result.hashes || pushHashes;
            applyTgtSort(result.tgtSort);
            Object.keys(result.events || {}).forEach(name => {
              this._fire(name, JSON.stringify(result.events[name]));
            });
          }).catch(() => {});
      };
      setTimeout(() => {
        this._fire('hello', JSON.stringify({ cid }));
        tick();
        cursorTick();
        pushTick();
        this._timer = setInterval(tick, 150);
        this._cursorTimer = setInterval(cursorTick, 16);
        this._pushTimer = setInterval(pushTick, 1500);
        // serve_web.py's _tgt_page nudges this after a tgt.sort so it shows now, not on the next tick.
        try { this._bc = new BroadcastChannel('preview-push'); this._bc.onmessage = pushTick; } catch (e) {}
      }, 30);
    }
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
    removeEventListener(type, fn) {
      const l = this._listeners[type] || [];
      const i = l.indexOf(fn);
      if (i >= 0) l.splice(i, 1);
    }
    _fire(type, data) { (this._listeners[type] || []).forEach(fn => fn({ data })); }
    _send(data) { if (this.onmessage) this.onmessage({ data }); }
    close() { clearInterval(this._timer); clearInterval(this._cursorTimer); clearInterval(this._pushTimer); if (this._bc) this._bc.close(); }
  }
  window.EventSource = MockEventSource;

  // Drive SOI by hand: no game, so nothing moves the target or presses a key on its own. Pass this
  // instance's own cid (window.__PREVIEW_STREAM_URL carries it) to see the display take focus, ''
  // to drop it; __soiPress stands in for one SOI keybind press, counter and all.
  // Present from the first frame, as the server has them — a client treats the first counter it
  // sees as a starting point rather than a press, so a field that only appears once it is pressed
  // would make that first press look like history and be ignored.
  FRAME.soiTarget = FRAME.soiTarget || '';
  FRAME.soiPane   = ('soiPane' in FRAME) ? FRAME.soiPane : -1;   // which surface is focused (-1 = none)
  FRAME.soiSeq    = FRAME.soiSeq    || 0;
  FRAME.soiAct    = FRAME.soiAct    || '';

  // Focus a surface: cid + which pane (0 = full view / top / left, 1 = the second pane). '' clears.
  window.__setSoiTarget = (cid, pane = 0) => { FRAME.soiTarget = cid || ''; FRAME.soiPane = cid ? pane : -1; };
  window.__soiPress = (act) => { FRAME.soiAct = act; FRAME.soiSeq = (FRAME.soiSeq || 0) + 1; };

  // An extension's LOCATE ON MAP by hand (Api.LocateOnMap): ring the unit and bump the count MAP
  // centers on. Same "present from frame 1" reasoning as the SOI counter above.
  FRAME.selectedUnitId     = FRAME.selectedUnitId     || 0;
  FRAME.selectedUnitCenter = FRAME.selectedUnitCenter || 0;
  window.__locateOnMap = (id) => { FRAME.selectedUnitId = id; FRAME.selectedUnitCenter++; };

  // Drive the MAP cursor by hand (docs/map-cursor.md): no game, so nothing moves it or presses
  // Cursor Select on its own. Same "present from frame 1" reasoning as the SOI fields above.
  FRAME.cursorX       = FRAME.cursorX       || 0;
  FRAME.cursorY       = FRAME.cursorY       || 0;
  FRAME.cursorSelSeq  = FRAME.cursorSelSeq  || 0;
  FRAME.mapAct        = FRAME.mapAct        || '';
  FRAME.mapActSeq     = FRAME.mapActSeq     || 0;
  FRAME.cursorSelHeld = FRAME.cursorSelHeld || false;

  // Set the cursor velocity, [-1,1] per axis — stands in for held direction keys or an axis.
  window.__cursorVec = (x, y) => { FRAME.cursorX = x; FRAME.cursorY = y; };
  // One Cursor Select press.
  window.__cursorSelect = () => { FRAME.cursorSelSeq = (FRAME.cursorSelSeq || 0) + 1; };
  // One MAP view-action press: 'toggle-follow' | 'zoom-in' | 'zoom-out'.
  window.__mapAct = (act) => { FRAME.mapAct = act; FRAME.mapActSeq = (FRAME.mapActSeq || 0) + 1; };
  // Overwrite frame fields, as a command the mock can't see would leave them (master-arms.set,
  // combat-mode.set, avn.toggle, a weapon switch): e.g.
  // __setFrame({ masterArmsOn: false, combatMode: 'aa', gear: 'down', selWeapon: 'GBU-12 Paveway' }).
  window.__setFrame = (s) => Object.assign(FRAME, s);
  // Hold/release Cursor Select by hand (docs/page-cursor.md) — stands in for a physically held key.
  window.__cursorHold = (held) => { FRAME.cursorSelHeld = !!held; };

  // Show the map immediately (avoids the initial /map 404 flash).
  window.addEventListener('DOMContentLoaded', () => {
    const mi = document.getElementById('map-img');
    if (mi) mi.src = '/map';                          // routed by the setter above
  });
})();
</script>
