// MAP's overlay bitmap is sized in device pixels (CSS size × devicePixelRatio) while every piece of
// geometry works in CSS px (cssSize). map.js is a browser composition root, so this follows
// map-track-follow.test.js's source-scan approach. It guards the regressions that would look fine
// at 100 % scaling and only break on a scaled display: reading overlay.width/height as the view size
// (hit-testing, pan and grid drift off by the ratio), a bitmap not multiplied by the ratio (MAP
// blurry again), the transform set before the resize that resets it, and a ratio change that never
// re-sizes the bitmap. Run: `node map-hidpi.test.js`.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// CRLF is normalised because a Windows checkout (core.autocrlf) writes the file with CRLF and the
// function-end scan looks for '\n}\n'. Line comments are blanked to same-length spaces so prose
// about overlay.width isn't scanned as code while every index still lines up with the file.
const source = fs.readFileSync(path.join(__dirname, 'map.js'), 'utf8')
  .replace(/\r\n/g, '\n')
  .replace(/(^|[^:'"])\/\/[^\n]*/g, (c, pre) => pre + ' '.repeat(c.length - pre.length));

function body(signature) {
  const start = source.indexOf(signature);
  const end = source.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start, 'could not isolate ' + signature);
  return { start, end, text: source.slice(start, end) };
}

const resize = body('function resizeOverlay()');
const dispose = body('function disposeMap()');
const draw = body('function drawOverlay()');

// The bitmap size is only ever written: by the sizing code and by disposal.
const re = /overlay\.(width|height)/g;
let m;
while ((m = re.exec(source))) {
  const inside = (b) => m.index > b.start && m.index < b.end;
  assert.ok(inside(resize) || inside(dispose),
    'overlay.' + m[1] + ' read outside resizeOverlay/disposeMap (line ' +
    source.slice(0, m.index).split('\n').length + '): use cssSize for geometry');
}

assert.ok(/Math\.round\(cssSize\.w \* dpr\)/.test(resize.text) && /Math\.round\(cssSize\.h \* dpr\)/.test(resize.text),
  'resizeOverlay must size the bitmap at CSS size × devicePixelRatio');
const lastSizeWrite = Math.max(resize.text.lastIndexOf('overlay.width ='), resize.text.lastIndexOf('overlay.height ='));
const transform = resize.text.indexOf('oc.setTransform(dpr, 0, 0, dpr, 0, 0)');
assert.ok(transform > lastSizeWrite,
  'the DPR transform must be set after the bitmap resize, which resets the context state');
assert.ok(resize.text.includes('appliedDpr = dpr'), 'resizeOverlay must record the ratio it applied');

assert.ok(draw.text.includes('if (currentDpr() !== appliedDpr) { resizeOverlay(); return; }'),
  'drawOverlay must re-size when devicePixelRatio changes without a panel resize');

console.log('map-hidpi.test.js: OK');
