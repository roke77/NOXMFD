// The TGT/TD (issue #47, docs/target-designator.md) and SQD/STAT (issue #117, docs/flight-lead-page.md)
// switches, which exist only while leading a squad: only a leader designates or watches the squad's
// status, so a member has neither TD nor STAT to reach. While leading, both pages of a pair carry
// MAIN plus the pair, `mark` on the live one, like the other hubs in nav-model.js; otherwise each page
// keeps its static baseline from there. Same shape ext-nav.js uses for "a NAV entry whose PRESENCE is
// discovered at runtime, not authored". Unlike EXT, whose install set never changes after BepInEx
// boots, squad leadership can change at any time, so this reacts to the live squad-state push
// (docs/sse-push-refactor.md) instead of scanning once. TD and STAT also refuse a non-leader
// themselves, and their baseline is a key back to TGT/SQD, so a pilot who stops leading with one of
// them open still has a way out.
//
// Both layouts load this before their own shell script (mfd.html/f35.html) and call
// TdNav.start(NAV, onChange) once at boot. onChange redraws the labels of an open page (PAGES): a
// squad is created on SQD itself, where STAT has to appear without leaving the page.
(function (root) {
  const PAIRS = [
    [ { label: 'TGT', action: 'tgt' }, { label: 'TD',   action: 'td' } ],
    [ { label: 'SQD', action: 'sqd' }, { label: 'STAT', action: 'stat' } ],
  ];
  const PAGES = [].concat.apply([], PAIRS).map(function (item) { return item.action; });

  // Pure: a page's finished nav, given its static baseline and whether this pilot leads a squad. No
  // I/O, no mutation of its arguments.
  function leaderNavPlan(page, base, isLeader) {
    if (!isLeader) return base.slice();
    const pair = PAIRS.find(function (p) { return p.some(function (item) { return item.action === page; }); });
    return [ { label: 'MAIN', action: 'main' } ].concat(pair.map(function (item) {
      return item.action === page ? Object.assign({ mark: true }, item) : item;
    }));
  }

  // Each page's static baseline, snapshotted by start() before the first apply replaces it in NAV.
  const bases = {};
  let wasLeader = false;

  // `s` is /squad's own {ready, state} shape — identical whether it came from the one-time bootstrap
  // fetch below or a later 'sqd-state' push (SseHub.cs wraps both the same way on purpose). td.js
  // listens for that same push directly (docs/sse-push-refactor.md) to catch a squad-ended edge
  // while it's open, so this only needs to keep the nav entries in sync, nothing more.
  function apply(NAV, s, onChange) {
    const isLeader = !!(s && s.ready && s.state && s.state.role === 'leader');
    if (isLeader === wasLeader) return;
    wasLeader = isLeader;
    PAGES.forEach(function (page) { NAV[page] = leaderNavPlan(page, bases[page], isLeader); });
    if (onChange) onChange();
  }

  function start(NAV, onChange) {
    PAGES.forEach(function (page) { bases[page] = NAV[page].slice(); });
    // One-time bootstrap fetch — covers the brief gap before the SSE-relayed 'sqd-state' push below
    // arrives (docs/sse-push-refactor.md), and standalone/preview contexts with no shell/telemetry-
    // source at all. Every update after this rides the push instead of a recurring poll.
    fetch('/squad').then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) { apply(NAV, s, onChange); })
      .catch(function () { /* /squad unreachable — same as "no squad" */ });
    window.addEventListener('message', function (e) {
      const m = e.data;
      if (!m || m.mfd !== true || m.type !== 'sqd-state') return;
      apply(NAV, m.data, onChange);
    });
  }

  const api = { PAGES: PAGES, leaderNavPlan: leaderNavPlan, start: start };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TdNav = api;
})(typeof self !== 'undefined' ? self : this);
