// Leader-only nav entries — TD under TGT (issue #47, docs/target-designator.md) and STAT under SQD
// (issue #117, docs/flight-lead-page.md) — appended and removed at runtime with live squad
// leadership: only a squad leader designates or watches the squad's status, so a member has neither
// page to reach. Same shape ext-nav.js uses for "a NAV entry whose PRESENCE is discovered at runtime,
// not authored" (both hubs' static baseline, nav-model.js, is just the MAIN back-link). Unlike EXT,
// whose install set never changes after BepInEx boots, squad leadership can change at any time, so
// this reacts to the live squad-state push (docs/sse-push-refactor.md) instead of scanning once. Both
// pages also refuse a non-leader themselves, so an entry that outlives its squad is harmless.
//
// Both layouts load this before their own shell script (mfd.html/f35.html) and call
// TdNav.start(NAV, onChange) once at boot. onChange redraws the labels of an open hub: a squad is
// created on SQD itself, where STAT has to appear without leaving the page.
(function (root) {
  // Hub page -> the entry its nav gains while leading.
  const LEADER_ENTRIES = {
    tgt: { label: 'TD',   action: 'td' },
    sqd: { label: 'STAT', action: 'stat' },
  };

  // Pure: a hub's finished nav, given its static baseline and whether this pilot leads a squad. No
  // I/O, no mutation of its arguments.
  function leaderNavPlan(hub, base, isLeader) {
    return isLeader ? base.concat([LEADER_ENTRIES[hub]]) : base.slice();
  }

  // Each hub's pristine static baseline, snapshotted by start() BEFORE anything appends to it. Every
  // apply rebuilds from THIS, never from NAV itself, so repeated applies don't add a second entry.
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
    Object.keys(bases).forEach(function (hub) { NAV[hub] = leaderNavPlan(hub, bases[hub], isLeader); });
    if (onChange) onChange();
  }

  function start(NAV, onChange) {
    Object.keys(LEADER_ENTRIES).forEach(function (hub) { bases[hub] = NAV[hub].slice(); });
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

  const api = { leaderNavPlan: leaderNavPlan, start: start };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TdNav = api;
})(typeof self !== 'undefined' ? self : this);
