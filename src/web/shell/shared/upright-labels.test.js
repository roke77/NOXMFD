// Self-check that both shells stand a page's nav labels upright, except on the pages listed here.
// Run: `node upright-labels.test.js`.
//
// Each shell names its upright pages by hand (mfd.js isVmainPage, f35.js UPRIGHT_LABELS), and a page
// left out still works: its labels just lie across it. Extension pages are not listed: they are
// upright on the F-35 glass through ExtNav, and horizontal on the bezel.
// Plain text scan, as in classic-button-wiring.test.js: neither shell loads outside a browser.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { CLASSIC_FULL, F35 } = require('./layout-pages.js');

// Pictures and lists with room for a horizontal label, plus the MAIN and EXT menus.
const HORIZONTAL = ['main', 'ext', 'map', 'mapcfg', 'tgp', 'tgpcfg', 'rwr', 'rdr', 'hsd', 'wpn', 'doc'];

const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const pick = (src, re, what) => { const m = src.match(re); assert.ok(m, `${what} not found`); return m[1]; };

const f35 = [...pick(read('../f35/f35.js'), /UPRIGHT_LABELS = \{([^}]*)\}/, 'UPRIGHT_LABELS').matchAll(/(\w+): true/g)].map((m) => m[1]);

const mfd = read('../classic/mfd.js');
const list = (name) => [...pick(mfd, new RegExp(`const ${name} = \\[([^\\]]*)\\]`), name).matchAll(/'(\w+)'/g)].map((m) => m[1]);
const classic = [...pick(mfd, /function isVmainPage\(p\) \{([^\n]*)\}/, 'isVmainPage').matchAll(/p === '(\w+)'/g)].map((m) => m[1])
  .concat(list('AVIONICS_PAGES'), list('WPT_PAGES'));

for (const [shell, pages, upright] of [['f35.js UPRIGHT_LABELS', F35, f35], ['mfd.js isVmainPage', CLASSIC_FULL, classic]]) {
  for (const page of Object.keys(pages)) {
    assert.strictEqual(upright.includes(page), !HORIZONTAL.includes(page),
      `'${page}': ${shell} and this test's HORIZONTAL list disagree on whether its nav labels stand upright`);
  }
}
console.log(`upright-labels.test.js: OK (${f35.length} F-35 and ${classic.length} classic pages)`);
