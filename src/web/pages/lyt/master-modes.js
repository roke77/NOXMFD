// The LYT page's Master Mode parts (docs/master-mode.md): the five cards, the editor a held card opens
// and the naming dialog behind THIS SCREEN. Everything shown comes from the shell's
// 'master-mode-state'; layouts and presets are fetched when the editor opens.

const SLOTS = 5;
const HOLD_MS = 500;
const VIEW_NAME = { classic: 'CLASSIC', f35: 'F-35' };
const STATUS = { self: 'THIS SCREEN', on: 'CONNECTED', off: 'NOT CONNECTED' };
const COMBAT = [['', 'AS IS'], ['all', 'ALL'], ['aa', 'A/A'], ['ag', 'A/G']];
const EMPTY_MODE = { name: '', screens: {}, hud: 0, tgt: 0, combat: '' };

const $ = (id) => document.getElementById(id);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (tag === 'button') e.type = 'button';
  return e;
}

function send(cmd, args) {
  sendCommand(cmd, args).catch((err) => console.warn('[lyt] ' + cmd + ' failed:', err));
}

// Escape, CANCEL and a press on the scrim close a dialog; Enter in its entry submits.
function wireDialog(scrim, input, error, cancel, submit) {
  const close = () => { scrim.hidden = true; };
  const setError = (text) => { input.classList.toggle('bad', !!text); error.textContent = text; };
  const name = () => MasterScreen.cleanName(input.value, input.maxLength);
  // The entry only ever holds a valid name. Rewriting it moves the caret to the end, hence the restore.
  function enforce() {
    const clean = name();
    if (clean === input.value) return;
    const caret = MasterScreen.cleanName(input.value.slice(0, input.selectionStart), input.maxLength).length;
    input.value = clean;
    input.setSelectionRange(caret, caret);
  }
  cancel.addEventListener('click', close);
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
  // A touch keyboard composes a whole word; rewriting the entry before the word ends garbles it.
  input.addEventListener('input', (e) => { setError(''); if (!e.isComposing) enforce(); });
  input.addEventListener('compositionend', enforce);
  document.addEventListener('keydown', (e) => {
    if (scrim.hidden) return;
    if (e.key === 'Enter' && e.target === input) { e.preventDefault(); if (!e.repeat) submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  return {
    close, setError, name,
    // focusEl: where the focus goes instead of the entry, which raises a tablet's keyboard.
    open(value, focusEl) {
      input.value = value;
      setError('');
      scrim.hidden = false;
      if (focusEl) focusEl.focus();
      else { input.focus(); input.select(); }
    },
  };
}

export function createMasterModes({ shell, toShell }) {
  let view = { name: '', cid: '', state: null, screens: [] };
  const modes = () => (view.state && view.state.modes) || [];
  const modeAt = (slot) => modes()[slot - 1] || EMPTY_MODE;

  // ── cards ────────────────────────────────────────────────────────────────────────────
  const cards = Array.from({ length: SLOTS }, (_, i) => {
    const slot = i + 1;
    const card = el('button', 'lit preset-card mm-card');
    const name = el('span', 'preset-name');
    const key = el('span', 'mm-card-key');
    card.append(name, key);
    $('mm-cards').appendChild(card);
    LayoutKeybinds.showKey('mode-' + slot, key);

    let timer = null, held = false;
    const cancelHold = () => clearTimeout(timer);
    const hold = () => { cancelHold(); held = true; openEditor(slot); };
    card.addEventListener('pointerdown', (e) => {
      held = false;
      cancelHold();
      if (e.button === 0) timer = setTimeout(hold, HOLD_MS);
    });
    // pointercancel: the press became a scroll.
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => card.addEventListener(t, cancelHold));
    // A long touch raises this too; it is also how a mouse or a keyboard's menu key opens the editor.
    card.addEventListener('contextmenu', (e) => { e.preventDefault(); hold(); });
    card.addEventListener('click', () => {
      if (held) { held = false; return; }   // the release that ends a hold
      if (modeAt(slot).name) send('master-mode.load', { index: slot });
    });
    return { card, name };
  });

  function renderCards() {
    const active = (view.state && view.state.active) || 0;
    cards.forEach((c, i) => {
      const name = modeAt(i + 1).name;
      c.name.textContent = name || 'EMPTY';
      c.card.classList.toggle('empty', !name);
      c.card.setAttribute('aria-pressed', String(active === i + 1));
      c.card.setAttribute('aria-label', 'Master mode ' + (i + 1) + ': ' + (name || 'empty'));
    });
  }

  // ── editor ───────────────────────────────────────────────────────────────────────────
  // draft: what SAVE will send. A screen without an entry, a 0 preset and '' combat are AS IS.
  let slot = 0, draft = null, layouts = [], presets = { hud: [], tgt: [] };
  const editor = wireDialog($('mm-edit'), $('mm-edit-name'), $('mm-edit-error'), $('mm-edit-cancel'), saveMode);

  function fetchPresets(url) {
    return fetch(url, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => d.presets || [])
      .catch(() => []);
  }

  function openEditor(n) {
    if (!$('mm-edit').hidden) return;
    Promise.all([LayoutStore.list(), fetchPresets('/hud-presets'), fetchPresets('/tgt-presets')]).then(([lib, hud, tgt]) => {
      // Without the layout list every choice would read MISSING.
      if (lib.failed) { console.warn('[lyt] master mode editor: no layout list'); return; }
      const mode = modeAt(n);
      slot = n;
      layouts = lib.layouts || [];
      presets = { hud, tgt };
      draft = { screens: Object.assign({}, mode.screens), hud: mode.hud, tgt: mode.tgt, combat: mode.combat };
      $('mm-edit-title').textContent = 'EDIT MASTER MODE ' + n;
      $('mm-edit-key').replaceChildren(LayoutKeybinds.slotBox('mode-' + n, 'SET KEY'));
      $('mm-edit-clear').disabled = !mode.name;
      renderScreens();
      renderPresets();
      const box = $('mm-edit').firstElementChild;
      editor.open(mode.name, mode.name ? box : null);   // only a new mode starts with typing a name
      box.scrollTop = 0;
    });
  }

  function choice(cls, on, pick) {
    const b = el('button', cls);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', pick);
    return b;
  }

  // A layout as a tile. layout null: AS IS, or MISSING when an id is given.
  function layoutTile(row, id, layout, i) {
    const tile = choice('mm-tile', row.pick === id, () => {
      if (id) draft.screens[row.name] = id; else delete draft.screens[row.name];
      renderScreens();
    });
    const text = layout ? layout.name : id ? 'MISSING' : 'AS IS';
    if (layout) {
      const thumb = LytRow.thumb(LytSlots.describeLayout(layout, i));
      thumb.classList.toggle('wide', layout.shell === 'f35');
      tile.appendChild(thumb);
    } else {
      tile.appendChild(el('span', 'lyt-row-thumb none'));
    }
    tile.appendChild(el('span', 'mm-tile-name', text));
    tile.title = text;
    return tile;
  }

  function renderScreens() {
    const rows = MasterRows.screenRows({ modes: modes(), picked: draft.screens, screens: view.screens, cid: view.cid, layouts });
    $('mm-edit-screens').replaceChildren(...rows.map((row) => {
      const line = el('div', 'mm-row');
      line.setAttribute('role', 'group');
      line.setAttribute('aria-label', row.name);
      const label = el('div', 'mm-row-label');
      label.append(el('span', 'mm-row-name', row.name), el('span', 'mm-row-view', VIEW_NAME[row.view] || ''),
                   el('span', 'mm-row-status ' + row.status, STATUS[row.status]));
      const tiles = el('div', 'mm-tiles' + (row.view === 'f35' ? ' wide' : ''));
      tiles.appendChild(layoutTile(row, '', null, 0));
      row.options.forEach((l, i) => tiles.appendChild(layoutTile(row, l.id, l, i)));
      if (row.stray) {
        const tile = layoutTile(row, row.stray.id, row.stray.layout, 0);
        tile.classList.add('stray');
        tiles.appendChild(tile);
      }
      line.append(label, tiles);
      return line;
    }));
  }

  // options: [value, text, empty]; an empty preset slot can't be picked, only shown when it already is.
  function presetRow(label, key, options) {
    const line = el('div', 'mm-row');
    line.setAttribute('role', 'group');
    line.setAttribute('aria-label', label);
    const lits = el('div', 'mm-lits');
    options.forEach(([value, text, empty]) => {
      const b = choice('lit mm-lit' + (empty ? ' empty' : ''), draft[key] === value, () => { draft[key] = value; renderPresets(); });
      b.disabled = !!empty;
      b.appendChild(el('span', 'preset-name', text));
      b.title = text;
      lits.appendChild(b);
    });
    line.append(el('span', 'mm-row-name', label), lits);
    return line;
  }

  function slotOptions(list) {
    return [[0, 'AS IS']].concat(Array.from({ length: SLOTS }, (_, i) => {
      const p = list.find((x) => x.index === i + 1);
      return p && p.hasData ? [i + 1, p.name] : [i + 1, 'EMPTY', true];
    }));
  }

  function renderPresets() {
    $('mm-edit-presets').replaceChildren(
      presetRow('HUD FILTER', 'hud', slotOptions(presets.hud)),
      presetRow('TGT FILTER', 'tgt', slotOptions(presets.tgt)),
      presetRow('COMBAT', 'combat', COMBAT));
  }

  function saveMode() {
    const name = editor.name();
    if (!name) { editor.setError('Enter a name.'); return; }
    send('master-mode.save', { index: slot, wname: name, text: JSON.stringify(draft) });
    editor.close();
  }
  $('mm-edit-save').addEventListener('click', saveMode);
  $('mm-edit-clear').addEventListener('click', () => { send('master-mode.clear', { index: slot }); editor.close(); });

  // ── this screen's name ───────────────────────────────────────────────────────────────
  // The address MAIN shows, which other devices can open too. The view's own path: `/` opens the view
  // last picked in that browser, and a new one has none.
  let base = location.origin;
  fetch('/config', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : {}))
    .then((cfg) => { base = cfg.nameUrl || cfg.localhost || base; })
    .catch(() => {});

  const nameInput = $('mm-naming-name');
  const naming = wireDialog($('mm-naming'), nameInput, $('mm-naming-error'), $('mm-naming-cancel'), saveName);
  const address = () => base + (shell === 'f35' ? '/f35' : '/') + '?screen=' + encodeURIComponent(naming.name());
  const showAddress = () => { $('mm-address').textContent = address().replace(/^https?:\/\//, ''); };

  $('mm-name').addEventListener('click', () => { naming.open(view.name); showAddress(); });
  nameInput.addEventListener('input', showAddress);

  function saveName() {
    const name = naming.name();
    if (!name) { naming.setError('Enter a name.'); return; }
    toShell({ act: 'rename-screen', name });
    naming.close();
  }
  $('mm-naming-save').addEventListener('click', saveName);

  // The async clipboard needs https or localhost, which a page open under the network name isn't.
  function copyByCommand(text) {
    const box = el('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { /* reported by the button */ }
    box.remove();
    return ok;
  }
  let copyTimer = null;
  $('mm-copy').addEventListener('click', () => {
    const text = address();
    const done = (ok) => {
      $('mm-copy').textContent = ok ? 'COPIED' : 'FAILED';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { $('mm-copy').textContent = 'COPY'; }, 1500);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => done(true), () => done(copyByCommand(text)));
    } else {
      done(copyByCommand(text));
    }
  });

  renderCards();
  return {
    update(m) {
      view = m;
      $('mm-name').textContent = m.name || '–';
      renderCards();
      if (!$('mm-edit').hidden) renderScreens();   // a screen connected or left while editing
    },
  };
}
