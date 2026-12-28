// This screen's half of Master Mode (docs/master-mode.md), shared by both shells: finds the screen's
// name, reports it to the plugin, and loads the active mode's layout for that name once per press.
//
// The plugin pushes two events, relayed by the tap: `master-mode` ({active, stamp, modes}) and
// `screens` (every connected screen's {cid, name, view}). The window's own name lives in its storage;
// the plugin only hands one out when there is none.
(function (root) {
  const NAME_KEY = 'screen-name';            // sessionStorage: this window. localStorage: this browser.
  const STAMP_KEY = 'master-mode-stamp';
  const NAME_MAX = 12;                       // MasterModeStore.MaxScreenNameLength
  const ASK_MS = 200;

  // MasterModeStore.Clean's rule, also applied to a master mode's name: letters, digits, punctuation and
  // symbols, in capitals. The second part drops emoji, which are symbols here but not in the plugin.
  function cleanName(raw, max) {
    return String(raw || '').replace(/[^\p{L}\p{Nd}\p{P}\p{S}]|[\u{10000}-\u{10ffff}]/gu, '').toUpperCase().slice(0, max || NAME_MAX);
  }

  // Where a window finds its name: its address, then its own storage, then the last name used in this
  // browser. That last one may belong to another open window, so it has to be asked for (`ask`).
  function findName(search, session, local) {
    const own = cleanName(new URLSearchParams(search).get('screen')) || cleanName(session);
    return own ? { name: own, ask: false } : { name: cleanName(local), ask: !!cleanName(local) };
  }

  // What a pushed state asks of the screen called `name`: null when its stamp was already handled (or
  // nothing was ever pressed), otherwise {stamp, layout}, layout '' when the mode leaves it as it is.
  // Every new stamp counts as handled, listed or not, so editing the active mode loads nothing.
  function decide(state, name, handled) {
    if (!state || !state.stamp || !state.active || state.stamp === handled) return null;
    const mode = state.modes[state.active - 1];
    return { stamp: state.stamp, layout: (mode && mode.screens && mode.screens[name]) || '' };
  }

  // Storage throws in some private-mode browsers; the window then keeps its name for this load only.
  function read(area, key) { try { return root[area].getItem(key) || ''; } catch (e) { return ''; } }
  function write(area, key, value) { try { root[area].setItem(key, value); } catch (e) {} }

  // Answers other windows of this browser that ask whether a name is taken, and asks them itself.
  // Two windows opening together both ask: the earlier one keeps the name.
  function askWindows(claim, done) {
    if (typeof root.BroadcastChannel !== 'function') { done(false); return; }
    const channel = new root.BroadcastChannel('noxmfd-screens');
    let taken = false;
    channel.onmessage = function (e) {
      const m = e.data || {};
      if (m.ask && m.ask === claim.name && claim.at < m.at) channel.postMessage({ have: m.ask, at: m.at });
      if (m.have && m.at === claim.at) taken = true;
    };
    if (!claim.at) { done(false); return; }
    channel.postMessage({ ask: claim.name, at: claim.at });
    setTimeout(function () { done(taken); }, ASK_MS);
  }

  // opts: view ('classic' | 'f35'), loadById(id), ready (a promise: the shell's own session restore is
  // done, which would otherwise overwrite the layout), onChange(msg) for the LYT page.
  function start(opts) {
    const found = findName(root.location.search, read('sessionStorage', NAME_KEY), read('localStorage', NAME_KEY));
    // at: 0 = the name is settled; otherwise when this window started asking for it.
    const claim = { name: found.name, at: found.ask ? Date.now() + Math.random() : 0 };
    let cid = '', state = null, screens = [], handled = read('sessionStorage', STAMP_KEY);
    let asked = false, restored = false;

    function snapshot() {
      return { mfd: true, type: 'master-mode-state', name: claim.name, view: opts.view, cid: cid,
               state: state, screens: screens };
    }
    function changed() { opts.onChange(snapshot()); }

    function keepName(name, typed) {
      claim.name = name;
      claim.at = 0;
      write('sessionStorage', NAME_KEY, name);
      // An automatic name doesn't replace the browser's stored one, which belongs to the window that
      // already had it.
      if (typed || !read('localStorage', NAME_KEY)) write('localStorage', NAME_KEY, name);
    }

    function report() {
      if (!asked || !cid) return;
      sendCommand('screen.name', { cid: cid, wname: claim.name, group: opts.view }).catch(function () {});
    }

    function apply() {
      if (!restored || !asked || !claim.name) return;
      const act = decide(state, claim.name, handled);
      if (!act) return;
      handled = act.stamp;
      write('sessionStorage', STAMP_KEY, handled);
      // A deleted layout, or one saved in the other view, isn't found: the screen stays as it is.
      if (act.layout) opts.loadById(act.layout);
    }

    askWindows(claim, function (taken) {
      asked = true;
      if (taken) { claim.name = ''; claim.at = 0; }
      else if (claim.name) keepName(claim.name, true);
      report();
      apply();
      changed();
    });
    opts.ready.then(function () { restored = true; apply(); });

    return {
      snapshot: snapshot,
      // Every connect, SSE reconnects included: the plugin forgets a screen when its connection ends.
      onCid: function (id) { cid = id; report(); },
      onState: function (data) { state = data; apply(); changed(); },
      onScreens: function (data) {
        screens = (data && data.screens) || [];
        const mine = screens.filter(function (s) { return s.cid === cid; })[0];
        if (mine && asked && !claim.name) { keepName(mine.name, false); apply(); }
        changed();
      },
      rename: function (raw) {
        const name = cleanName(raw);
        if (!name || name === claim.name) return;
        keepName(name, true);
        // A reload would bring the old name back from the address.
        const params = new URLSearchParams(root.location.search);
        if (params.has('screen')) {
          params.set('screen', name);
          root.history.replaceState(null, '', root.location.pathname + '?' + params + root.location.hash);
        }
        sendCommand('screen.rename', { cid: cid, wname: name }).catch(function () {});
        changed();
      },
    };
  }

  const api = { start: start, cleanName: cleanName, findName: findName, decide: decide, NAME_MAX: NAME_MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MasterScreen = api;
})(typeof self !== 'undefined' ? self : this);
