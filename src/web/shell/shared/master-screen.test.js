// Self-check for a screen's half of Master Mode (docs/master-mode.md). Run: node master-screen.test.js
const assert = require('assert');
global.self = globalThis;   // the module's window
const M = require('./master-screen.js');

// ── finding the name ───────────────────────────────────────────────────────────────────
assert.deepStrictEqual(M.findName('?screen=left', 'TABLET', 'MFD-1'), { name: 'LEFT', ask: false }, 'the address wins');
assert.deepStrictEqual(M.findName('', 'tablet', 'MFD-1'), { name: 'TABLET', ask: false }, 'then this window');
assert.deepStrictEqual(M.findName('', '', 'MFD-1'), { name: 'MFD-1', ask: true }, "the browser's name may be another window's");
assert.deepStrictEqual(M.findName('?screen=%20', '', ''), { name: '', ask: false }, 'nothing: the plugin names it');
assert.strictEqual(M.cleanName('  a very long screen name '), 'AVERYLONGSCR');
assert.strictEqual(M.cleanName('a\nb\u00a0c\u200bd\u{1f600}'), 'ABCD', 'no spaces of any kind, control characters or emoji');
assert.strictEqual(M.cleanName('a/a-#1_ñ+"é"'), 'A/A-#1_Ñ+"É"', 'special characters and accents stay');
assert.strictEqual(M.cleanName('strike package north east', 24), 'STRIKEPACKAGENORTHEAST', "a master mode's longer limit");

// ── which presses it acts on ───────────────────────────────────────────────────────────
const state = { active: 2, stamp: '100', modes: [{ screens: {} }, { screens: { LEFT: 'l_1' } }] };
assert.strictEqual(M.decide(null, 'LEFT', ''), null);
assert.strictEqual(M.decide({ active: 0, stamp: '', modes: [] }, 'LEFT', ''), null, 'nothing pressed yet');
assert.deepStrictEqual(M.decide(state, 'LEFT', ''), { stamp: '100', layout: 'l_1' });
assert.strictEqual(M.decide(state, 'LEFT', '100'), null, 'already handled: a reload loads nothing');
assert.deepStrictEqual(M.decide(state, 'RIGHT', '99'), { stamp: '100', layout: '' }, 'not in the mode: handled, nothing loaded');
assert.strictEqual(M.decide({ active: 0, stamp: '100', modes: state.modes }, 'LEFT', '99'), null, 'the active mode was cleared');

// ── the running part, on a fake window ─────────────────────────────────────────────────
function store(init) {
  const d = Object.assign({}, init);
  return { getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; }, d };
}
const sent = [];
global.sendCommand = (cmd, args) => { sent.push([cmd, args]); return Promise.resolve(); };
const channels = [];
class Channel {
  constructor() { channels.push(this); }
  postMessage(data) { channels.forEach((c) => { if (c !== this && c.onmessage) c.onmessage({ data }); }); }
}
// The module reads its window as globals; `use` swaps in one window's before each step.
function use(w) { Object.assign(globalThis, w); }
Object.defineProperty(globalThis, 'sessionStorage', { value: null, writable: true, configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: null, writable: true, configurable: true });
Object.defineProperty(globalThis, 'BroadcastChannel', { value: Channel, writable: true, configurable: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const local = store();
  const replaced = [];
  const windowOf = (search, session) => ({
    location: { search, pathname: '/', hash: '' }, sessionStorage: session || store(), localStorage: local,
    history: { replaceState: (a, b, url) => replaced.push(url) },
  });
  const open = (loaded, ready) => M.start({ view: 'classic', loadById: (id) => loaded.push(id), ready: ready || Promise.resolve(), onChange() {} });

  // A first window has no name: the plugin gives it one, which it keeps.
  const w1 = windowOf('');
  use(w1);
  const loaded1 = [];
  const s1 = open(loaded1);
  s1.onCid('c1');
  await wait(0);
  assert.deepStrictEqual(sent.pop(), ['screen.name', { cid: 'c1', wname: '', group: 'classic' }]);
  s1.onScreens({ screens: [{ cid: 'other', name: 'TABLET' }, { cid: 'c1', name: 'MFD-1' }] });
  assert.strictEqual(w1.sessionStorage.d['screen-name'], 'MFD-1');
  assert.strictEqual(local.d['screen-name'], 'MFD-1');

  // A second window of the same browser finds that name taken, and asks for its own.
  const w2 = windowOf('');
  use(w2);
  const s2 = open([]);
  s2.onCid('c2');
  await wait(300);
  assert.deepStrictEqual(sent.pop(), ['screen.name', { cid: 'c2', wname: '', group: 'classic' }]);
  s2.onScreens({ screens: [{ cid: 'c2', name: 'MFD-2' }] });
  assert.strictEqual(w2.sessionStorage.d['screen-name'], 'MFD-2');
  assert.strictEqual(local.d['screen-name'], 'MFD-1', "the browser's name stays the first window's");

  // A press loads this screen's layout once; the same stamp again (a reconnect) loads nothing.
  use(w1);
  const press = { active: 1, stamp: '5', modes: [{ screens: { 'MFD-1': 'l_a' } }] };
  s1.onState(press);
  s1.onState(press);
  assert.deepStrictEqual(loaded1, ['l_a']);
  assert.strictEqual(w1.sessionStorage.d['master-mode-stamp'], '5');

  // A late screen waits for its session restore, then catches up.
  const late = windowOf('?screen=left');
  use(late);
  const loadedLate = [];
  let restore;
  const s3 = open(loadedLate, new Promise((r) => { restore = r; }));
  s3.onCid('c3');
  s3.onState({ active: 1, stamp: '5', modes: [{ screens: { LEFT: 'l_b' } }] });
  await wait(0);
  assert.deepStrictEqual(loadedLate, [], 'not before the session restore');
  restore();
  await wait(0);
  assert.deepStrictEqual(loadedLate, ['l_b']);

  // Renaming updates the address it was opened with, and doesn't load what the new name has.
  s3.rename(' right ');
  assert.deepStrictEqual(sent.pop(), ['screen.rename', { cid: 'c3', wname: 'RIGHT' }]);
  assert.deepStrictEqual(replaced, ['/?screen=RIGHT']);
  s3.onState({ active: 1, stamp: '5', modes: [{ screens: { RIGHT: 'l_c' } }] });
  assert.deepStrictEqual(loadedLate, ['l_b']);

  console.log('master-screen.test.js: OK');
})();
