// The SCREENS rows of the master mode editor (docs/master-mode.md). Pure: no DOM, no fetch.
//
// Classic <script> (global MasterRows) like lyt-slots.js, so Node can load it for its self-check.
(function (root) {
  // o.modes: every slot's {screens: {name: layout id}}; o.picked: the edited one's {name: layout id} as
  // the editor has it now; o.screens: the connected [{cid, name, view}]; o.cid: this screen's;
  // o.layouts: every saved layout [{id, name, shell, data}].
  //
  // One row per connected screen, then one per screen that only the modes know. A row offers the
  // layouts of the screen's own view, since a master mode never switches it between CLASSIC and F-35.
  function screenRows(o) {
    const byId = {};
    o.layouts.forEach(function (l) { byId[l.id] = l; });
    const rows = [], seen = {};
    function add(name, view, status) {
      if (!name || seen[name]) return;
      seen[name] = true;
      const pick = o.picked[name] || '';
      const options = o.layouts.filter(function (l) { return l.shell === view; });
      // The mode's own choice stays visible when the screen can't load it, so saving doesn't drop it.
      const stray = pick && !options.some(function (l) { return l.id === pick; });
      rows.push({ name: name, view: view, status: status, pick: pick, options: options,
                  stray: stray ? { id: pick, layout: byId[pick] || null } : null });
    }
    // This screen first among namesakes: two screens can share a name.
    const mine = o.screens.filter(function (s) { return s.cid === o.cid; });
    o.screens.forEach(function (s) {
      const self = mine.some(function (m) { return m.name === s.name; });
      add(s.name, self ? mine[0].view : s.view, self ? 'self' : 'on');
    });
    // The edited mode first: its layout decides the view of a screen that isn't connected.
    const maps = [o.picked].concat(o.modes.map(function (m) { return m.screens || {}; }));
    maps.forEach(function (map) {
      Object.keys(map).forEach(function (name) {
        const known = maps.map(function (m) { return byId[m[name]]; }).filter(Boolean)[0];
        add(name, known ? known.shell : '', 'off');
      });
    });
    return rows;
  }

  const api = { screenRows: screenRows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MasterRows = api;
})(typeof self !== 'undefined' ? self : this);
