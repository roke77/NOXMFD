// LYT page (docs/lyt-rework.md; lyt.html for the message contract). Renders the SAVED rows from
// /layout-options and asks the shell for the two things only it can do: switch shell, apply a layout.

import { createMasterModes } from './master-modes.js';

const rowsEl = document.getElementById('lyt-rows');
// The shell hosting this page: CLASSIC serves it as /lyt, F-35 as /lyt?f35. Its card is the current
// one, and SAVED lists its layouts.
const shell = new URLSearchParams(location.search).has('f35') ? 'f35' : 'classic';
document.body.dataset.shell = shell;   // lyt.css shapes the row thumbnails by it

function toShell(msg) { window.parent.postMessage(Object.assign({ mfd: true, type: 'lyt-act' }, msg), '*'); }

document.querySelectorAll('.lyt-shell').forEach((card) => {
  card.setAttribute('aria-pressed', String(card.dataset.shell === shell));
  card.addEventListener('click', () => toShell({ act: card.dataset.shell }));
});

const masterModes = createMasterModes({ shell, toShell });

// The SAVE / LOAD key boxes stand in for their placeholders.
document.querySelectorAll('[data-bind]').forEach((slot) => {
  slot.replaceWith(LayoutKeybinds.slotBox(slot.dataset.bind, 'SET KEY'));
});

function refresh() {
  LayoutStore.list().then((data) => {
    if (data.failed) return;   // can't reach the game: keep what is shown rather than an empty library
    LytRow.renderList(
      rowsEl,
      (data.layouts || []).filter((l) => l.shell === shell),
      { onLoad: (row) => toShell({ act: 'load', id: row.id }), changed: refreshSoon },
    );
  });
}

// A save/rename/delete is queued for the plugin's main thread, so the list is read a moment after
// the command's response rather than at it.
let refreshTimer = null;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 300);
}

window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || m.mfd !== true) return;
  if (m.type === 'layouts-changed') refreshSoon();
  else if (m.type === 'master-mode-state') masterModes.update(m);
});

refresh();
