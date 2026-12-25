# MAP: contact icon settings

Status: **built**. Three settings on MAP CFG change how MAP draws contact icons. The defaults leave
MAP looking as it does without them.

**Still needs an in-game check:**
- Each control changes MAP at once, in a split pane beside MAP CFG and on a second device.
- The values survive a game restart, and RESET TO DEFAULT restores all three.
- FILTERED CONTACTS: with a TGT category switched off, DARK / GAME / BRIGHT each still read as
  filtered next to a live contact.
- BLEND OVERLAPS over a bright part of a real map image (desert, snow): icons stay readable.

## Goal

Overlapping contacts hide each other on MAP, and how strongly a filtered contact should be dimmed is
a matter of taste. Players choose; nobody's MAP changes until they do.

| Setting | Control | Default | Effect |
|---|---|---|---|
| CONTACT OPACITY | slider, 50-100 % in tens | 100 % | multiplies every contact icon's opacity |
| FILTERED CONTACTS | DARK / GAME / BRIGHT | GAME | how a contact the TGT filters leave out is marked |
| BLEND OVERLAPS | ON / OFF | OFF | draws contact icons with `screen` compositing |

| Filtered style | Colour | Opacity |
|---|---|---|
| DARK | ×0.4 | unchanged |
| GAME | ×0.67 | ×0.67, as the in-game map does (`UnitMapIcon_UpdateColor`) |
| BRIGHT | ×0.85 | ×0.85 |

## Decisions

- **Off by default.** `screen` adds colours, so a friendly over a hostile reads as neither
  faction (green over red gives yellow, blue over red magenta). MAP CFG says so beside the toggle.
- **50 % is the lowest opacity**, so a contact can't be hidden by accident. A stale contact still
  fades to half of whatever is set.
- **Contact icons only.** The player's own icon, target boxes, status rings, jam glyphs, name labels
  and missile warnings are drawn as before, so the cues that matter most stay solid.
- **Named styles instead of two more sliders** for filtered contacts: colour and opacity only look
  right in certain pairs.

## Path

`RatesConfig` (hidden `ConfigEntry`s `MapContactOpacity`, `MapFilteredContacts`,
`MapBlendOverlaps`) → every telemetry frame (`contactOpacity`, `filteredContacts`, `blendOverlaps`),
like MAP CFG's other display toggles, so a change made in any pane or browser reaches every MAP →
`map-icon-style.js` (pure, `map-icon-style.test.js`) → `map.js`. MAP CFG reads `/rates-config` and
writes `rates.set`. A frame without the fields draws the defaults.

## Cost

None measurable: with 404 contacts on a 1094x1923 canvas, a forced-flush redraw in the preview takes
18-19 ms (median) with 80 % / DARK / blending on, against 19-20 ms with the defaults. The three fields
add about 70 bytes to a telemetry frame.
