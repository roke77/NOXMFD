// Extension nav discovery (docs/extensions-api.md) — merges installed extensions into the
// shared NAV table at runtime. NAV.ext's static baseline (nav-model.js) is just the MAIN
// back-link; this fills in one sub-item per installed extension, plus a matching NAV[<id>] (its
// own MAIN-only back-link) so its page can render nav labels the same way any other frame-hosted
// page does. This is the one NAV entry whose CONTENTS, not just its presence, are discovered
// rather than authored — every other page in nav-model.js is hand-written and test-pinned.
//
// Both layouts load this before their own shell script (mfd.html/f35.html) and call
// ExtNav.load(NAV) once at boot.
(function (root) {
  // Pure: given NAV.ext's current (static) contents and the manifest's items, returns the
  // finished NAV.ext array plus one NAV[id] array per extension. No I/O, no mutation of its
  // arguments — load() below is the only place that touches the shared NAV object itself.
  function buildExtNavPlan(baseExtNav, items) {
    var ext = baseExtNav.concat(items.map(function (it) {
      return { label: it.label, action: it.id };
    }));
    var perExtension = {};
    items.forEach(function (it) {
      // Every extension page gets the same single MAIN back-link, not the full N-way sibling
      // swap NAV.akf's group gives MIS/OBJ/BDF/PAL — jumping between two installed extensions
      // costs a trip through MAIN. Once there are enough real extensions to matter, give each
      // NAV[id] the same sibling list NAV.ext carries (minus itself), mirroring the AKF fold.
      perExtension[it.id] = [{ label: 'MAIN', action: 'main' }];
    });
    return { ext: ext, perExtension: perExtension };
  }

  var extIds = new Set();

  function isExtensionPage(name) { return extIds.has(name); }

  // Bezel keys an extension page declares for itself (docs/extension-page-kit.md section 1). The
  // page names which keys, never where: each becomes an ordinary NAV item after MAIN, so both
  // layouts place, page and style it exactly like a built-in page's. Its action is namespaced so
  // it can never collide with a shell action; the shell hands a press back to the page.
  var KEY_PREFIX = 'extkey:';
  var MAX_KEYS = 10;      // a Classic full view's 12 keys, less MAIN, with one to spare
  var MAX_LABEL = 8;
  var KEY_ID = /^[a-z0-9-]{1,24}$/;

  // Pure: a page's untrusted ext-keys list → NAV items. Hidden, malformed and duplicate entries
  // are dropped; primary lights the key, disabled shows it unwired.
  function pageKeyItems(keys) {
    var out = [], seen = {};
    if (!Array.isArray(keys)) return out;
    for (var i = 0; i < keys.length && out.length < MAX_KEYS; i++) {
      var k = keys[i];
      if (!k || typeof k.id !== 'string' || !KEY_ID.test(k.id) || seen[k.id] || k.hidden === true) continue;
      seen[k.id] = true;
      var label = typeof k.label === 'string' && k.label.trim() ? k.label.trim() : k.id.toUpperCase();
      var item = { label: label.slice(0, MAX_LABEL), action: KEY_PREFIX + k.id };
      if (k.primary === true) item.mark = true;
      if (k.disabled === true) item.pending = true;
      out.push(item);
    }
    return out;
  }

  // The extension key id a nav action names, or null for any other action.
  function keyIdOf(action) {
    return typeof action === 'string' && action.indexOf(KEY_PREFIX) === 0 ? action.slice(KEY_PREFIX.length) : null;
  }

  // Replaces NAV[id]'s keys with the page's declared ones, MAIN always first. Returns whether
  // anything changed, so a page resending the same list costs no re-render.
  function applyPageKeys(NAV, id, keys) {
    if (!extIds.has(id)) return false;
    var next = [{ label: 'MAIN', action: 'main' }].concat(pageKeyItems(keys));
    if (JSON.stringify(next) === JSON.stringify(NAV[id])) return false;
    NAV[id] = next;
    return true;
  }

  // Visibility sync both shells share (docs/extension-page-kit.md section 2). frames: every frame
  // that can hold a page, as { win, page, shown }. Posts 'ext-visible' to each extension page whose
  // state changed since `sent` (a Map, win -> last value; delete a win to resend to a fresh
  // document) and returns the comma-separated ids on screen, the display's ext.view report.
  function syncVisible(frames, sent, tabShown) {
    var pages = [];
    frames.forEach(function (f) {
      if (!f.win || !extIds.has(f.page)) return;
      var on = !!f.shown && tabShown;
      if (on && pages.indexOf(f.page) === -1) pages.push(f.page);
      if (sent.get(f.win) === on) return;
      sent.set(f.win, on);
      f.win.postMessage({ mfd: true, type: 'ext-visible', on: on }, '*');
    });
    return pages.sort().join(',');
  }

  // NAV.ext's pristine static baseline (just the MAIN back-link, from nav-model.js), snapshotted
  // the first time load() runs — BEFORE anything appends to it. Every load() rebuilds NAV.ext from
  // THIS, never from NAV.ext itself, so a rescan (EXT clicked again) replaces the extension list
  // instead of concatenating a second copy onto what an earlier scan already added.
  var extBase = null;

  // Fetches /ext-manifest and applies the plan into the live, shared NAV object — the same object
  // every page/shell already holds a reference to via NavModel.NAV. Mutating it in place is
  // deliberate. Called once at boot, and again every time the EXT nav item is clicked (mfd.js/
  // f35.js) — BepInEx doesn't hot-reload plugins, so an extension already found never needs to be
  // un-found, but one that registers AFTER this browser tab loaded (a real, observed race: the
  // extension's own Awake() hadn't run yet when EXT was first fetched) needs a later click to
  // still pick it up rather than requiring a full page reload.
  function load(NAV) {
    if (!extBase) extBase = NAV.ext.slice();
    return fetch('/ext-manifest').then(function (r) { return r.ok ? r.json() : []; })
      .then(function (items) {
        if (!Array.isArray(items) || items.length === 0) return;
        var plan = buildExtNavPlan(extBase, items);
        NAV.ext = plan.ext;
        Object.keys(plan.perExtension).forEach(function (id) {
          // A rescan keeps the keys an open page already declared (applyPageKeys).
          if (!extIds.has(id)) NAV[id] = plan.perExtension[id];
          extIds.add(id);
        });
      })
      .catch(function () { /* /ext-manifest unreachable — same as "no extensions installed" */ });
  }

  var api = { buildExtNavPlan: buildExtNavPlan, load: load, isExtensionPage: isExtensionPage,
              pageKeyItems: pageKeyItems, keyIdOf: keyIdOf, applyPageKeys: applyPageKeys,
              syncVisible: syncVisible,
              // Tests only: mark ids as installed without a fetch.
              _addIds: function (ids) { ids.forEach(function (id) { extIds.add(id); }); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ExtNav = api;
})(typeof self !== 'undefined' ? self : this);
