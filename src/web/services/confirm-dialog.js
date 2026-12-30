// Asks before something that can't be undone, in the SAVE PRESET dialog's frame
// (shared/preset-dialog.css, which the host document links). One at a time.
//
//   ConfirmDialog.ask({ title, text, ok }) -> Promise<boolean>   ok: the red button's label
//
// It opens on CANCEL, so a stray Enter or Select changes nothing. Classic <script>, not a module,
// for the shells' sake.
(function (root) {
  let finish = null;   // settles the open question, or null

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function button(cls, label, answer) {
    const b = el('button', 'preset-kp-btn pad-hoverable' + cls, label);
    b.type = 'button';
    b.addEventListener('click', function () { finish(answer); });
    return b;
  }

  // Captured on window, ahead of the document listeners of a dialog this one may be covering, so
  // Escape closes only the question.
  function onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    finish(false);
  }

  function ask(opts) {
    if (finish) finish(false);
    return new Promise(function (resolve) {
      const scrim = el('div', 'preset-kp-scrim confirm-scrim');
      const box = el('div', 'preset-kp');
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', opts.title);
      box.appendChild(el('div', 'preset-kp-title', opts.title));
      if (opts.text) box.appendChild(el('div', 'preset-kp-text', opts.text));
      const actions = el('div', 'preset-kp-actions confirm-actions');
      const cancel = button('', 'CANCEL', false);
      actions.appendChild(cancel);
      actions.appendChild(button(' clear', opts.ok, true));
      box.appendChild(actions);
      scrim.appendChild(box);
      scrim.addEventListener('pointerdown', function (e) { if (e.target === scrim) finish(false); });
      finish = function (answer) {
        finish = null;
        window.removeEventListener('keydown', onKey, true);
        scrim.remove();
        resolve(answer);
      };
      window.addEventListener('keydown', onKey, true);
      document.body.appendChild(scrim);
      cancel.focus();
    });
  }

  root.ConfirmDialog = { ask: ask };
})(typeof self !== 'undefined' ? self : this);
