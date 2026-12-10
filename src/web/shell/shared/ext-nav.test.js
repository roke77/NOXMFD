// Run: `node ext-nav.test.js`. Covers the pure core of ext-nav.js: buildExtNavPlan and the
// declared page keys (pageKeyItems/keyIdOf/applyPageKeys) and visibility (syncVisible).
// load()'s fetch + mutation glue is deliberately thin and untested here, same convention the
// rest of this codebase uses for fetch/DOM glue (see nav-model.js's own test for the parallel
// "pure logic tested, wiring isn't" split).
const assert = require('assert');
const { buildExtNavPlan } = require('./ext-nav.js');

// No extensions: NAV.ext stays exactly its static baseline, no per-extension entries.
{
  const plan = buildExtNavPlan([{ label: 'MAIN', action: 'main' }], []);
  assert.deepStrictEqual(plan.ext, [{ label: 'MAIN', action: 'main' }]);
  assert.deepStrictEqual(plan.perExtension, {});
}

// One extension: appended after MAIN, plus its own MAIN-only back-link.
{
  const plan = buildExtNavPlan([{ label: 'MAIN', action: 'main' }],
    [{ id: 'example-camera', label: 'CAM' }]);
  assert.deepStrictEqual(plan.ext, [
    { label: 'MAIN', action: 'main' },
    { label: 'CAM', action: 'example-camera' },
  ]);
  assert.deepStrictEqual(plan.perExtension, {
    'example-camera': [{ label: 'MAIN', action: 'main' }],
  });
}

// Multiple extensions: each gets its own back-link entry; NAV.ext lists all of them in
// whatever order they're given (the server sorts by id — this function just preserves it).
{
  const plan = buildExtNavPlan([{ label: 'MAIN', action: 'main' }], [
    { id: 'aaa', label: 'AAA' },
    { id: 'bbb', label: 'BBB' },
  ]);
  assert.deepStrictEqual(plan.ext.map(function (i) { return i.action; }), ['main', 'aaa', 'bbb']);
  assert.ok(plan.perExtension.aaa && plan.perExtension.bbb);
}

// The input array is never mutated — buildExtNavPlan must be safe to call with NAV.ext's live
// baseline without corrupting it if called twice (e.g. a future re-fetch).
{
  const base = [{ label: 'MAIN', action: 'main' }];
  buildExtNavPlan(base, [{ id: 'x', label: 'X' }]);
  assert.deepStrictEqual(base, [{ label: 'MAIN', action: 'main' }]);
}

// Declared page keys (docs/extension-page-kit.md section 1): untrusted input from the page.
{
  const { pageKeyItems, keyIdOf, applyPageKeys, _addIds } = require('./ext-nav.js');
  assert.deepStrictEqual(pageKeyItems([
    { id: 'send', label: 'SEND', primary: true },
    { id: 'last', label: 'LAST', hidden: true },
    { id: 'size-up', label: 'LONGLABEL99', disabled: true },
    { id: 'Bad Id', label: 'X' },
    { id: 'send', label: 'DUP' },
    'junk', null,
  ]), [
    { label: 'SEND', action: 'extkey:send', mark: true },
    { label: 'LONGLABE', action: 'extkey:size-up', pending: true },
  ]);
  assert.strictEqual(pageKeyItems(Array.from({ length: 15 }, (_, i) => ({ id: 'k' + i }))).length, 10,
    'at most 10 keys');
  assert.strictEqual(pageKeyItems({ id: 'x' }).length, 0, 'a non-array declares nothing');
  assert.strictEqual(pageKeyItems([{ id: 'filter' }])[0].label, 'FILTER', 'missing label falls back to the id');

  assert.strictEqual(keyIdOf('extkey:send'), 'send');
  assert.strictEqual(keyIdOf('main'), null);

  const NAV = { chat: [{ label: 'MAIN', action: 'main' }] };
  assert.strictEqual(applyPageKeys(NAV, 'chat', [{ id: 'send' }]), false, 'an uninstalled id is ignored');
  _addIds(['chat']);
  assert.strictEqual(applyPageKeys(NAV, 'chat', [{ id: 'send', label: 'SEND' }]), true);
  assert.deepStrictEqual(NAV.chat, [{ label: 'MAIN', action: 'main' }, { label: 'SEND', action: 'extkey:send' }],
    'MAIN stays first');
  assert.strictEqual(applyPageKeys(NAV, 'chat', [{ id: 'send', label: 'SEND' }]), false, 'same list, no change');
  assert.strictEqual(applyPageKeys(NAV, 'chat', [{ id: 'main', label: 'GONE' }]), true);
  assert.strictEqual(NAV.chat[0].action, 'main', "a key named 'main' can't replace MAIN");
  assert.strictEqual(NAV.chat[1].action, 'extkey:main');
}

// Visibility: posts only on change, reports what's on screen (sorted, once per id).
{
  const { syncVisible } = require('./ext-nav.js');   // 'chat' is installed (above)
  const win = () => { const w = { got: [], postMessage: (m) => w.got.push(m.on) }; return w; };
  const a = win(), b = win(), core = win(), sent = new Map();
  const frames = [{ win: a, page: 'chat', shown: true }, { win: b, page: 'chat', shown: false },
                  { win: core, page: 'map', shown: true }, { win: null, page: 'chat', shown: true }];
  assert.strictEqual(syncVisible(frames, sent, true), 'chat');
  assert.strictEqual(syncVisible(frames, sent, true), 'chat');
  assert.deepStrictEqual([a.got, b.got, core.got], [[true], [false], []], 'once per change, core pages untouched');
  assert.strictEqual(syncVisible(frames, sent, false), '', 'a background tab shows nothing');
  assert.deepStrictEqual(a.got, [true, false]);
  sent.delete(a);   // a fresh document in that frame
  syncVisible(frames, sent, false);
  assert.deepStrictEqual(a.got, [true, false, false], 'a fresh document is told again');
}

console.log('ext-nav.test.js: OK');
