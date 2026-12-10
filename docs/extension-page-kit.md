# Extension page kit — bezel keys, visibility, data delivery

## Status

**Status: built on `feature/extension-page-kit`, not yet merged; checked in the browser harness, not
yet in game.** Extension API version 9.

NOXMFD grows by extension rather than by outside contributions to its core, so an extension page
has to be able to do everything a built-in page does without reaching into the shell. Today it
cannot. The CHAT extension (a third-party chat and event-feed page) shows the gaps: to work in both
layouts it

- takes over the shell's bezel keys through `window.parent.document` (`#keys-left .key[data-pos]`,
  `#overlay`, `.nav-grid`, `--osb-vw`, `osb-r`, the `split-*` classes and `pane-top`/`pane-bot`
  ids),
- runs its own heartbeat lease (a token posted every second, expired after 3 s, released with
  `sendBeacon`) and measures its own iframe's computed style to learn whether it is on screen,
- fetches its own `state.json` at 5 Hz and opens a second `EventSource('/stream')`, because the
  shells forward an extension's slice only from mission frames and never forward `PublishEvent`
  events.

Every one of those depends on shell internals NOXMFD changes freely, and breaks silently when they
do. The API stays generic: nothing in it knows about chat.

## What it adds

| Surface | Side | Purpose |
|---|---|---|
| `ext-keys` / `ext-key` messages | page ⇄ shell | Bezel/OSB keys for an extension page, placed by the layout. |
| `ext-visible` message | shell → page | The page's frame or pane became visible / hidden. |
| `Api.IsPageOpen(id)` | plugin | Whether any connected display is showing the page now. |
| Ping-slice and event forwarding | shell → page | Extension data reaches the page outside a mission and on its own SSE event. |
| `/assets/shared/ext-page.js` | page | One small client: state, events, visibility, keys, commands. |
| Slice/event size cap | plugin | One extension cannot bloat every telemetry frame. |
| Conventions in `extensions-api.md` | docs | Plugin GUID namespace, colour tokens, LAN trust. |

## 1. Bezel keys for extension pages

`NAV[<id>]` is already the one hook: `ext-nav.js` gives every extension page a MAIN-only entry and
both shells render it like any frame-hosted page's nav. The page declares its keys and the shell
merges them into that entry:

```js
// page → shell; resend the whole list on any change (label, disabled, hidden).
{ mfd: true, type: 'ext-keys', keys: [
  { id: 'filter', label: 'ALL' },
  { id: 'last',   label: 'LAST', hidden: true },
  { id: 'send',   label: 'SEND', primary: true, disabled: false }
] }

// shell → page, on a press of one of them
{ mfd: true, action: 'ext-key', id: 'send' }
```

Design decisions:

1. **The layout owns placement.** The page says *which* keys, never *where*. Classic full view,
   Classic split panes (three keys per side per pane) and F-35 portals place them with the same
   rules and label insets as built-in pages; keys that don't fit page with the existing
   `pagedListCells` prev/next pair, as EXT's own list does. No extension ever sets a position,
   size, inset or colour.
2. **MAIN stays first and reserved.** Declared keys come after it; an extension cannot hide or
   replace it.
3. **Actions are namespaced.** A declared key becomes the nav action `extkey:<keyId>`, so it can
   never collide with a shell action (`main`, `ext`, `pin`, …). The shell's dispatch forwards any
   `extkey:` action to the frame or pane that owns the page — in split view, the pane whose key
   was pressed.
4. **One fixed style vocabulary.** `primary` (filled, like a commit key), `disabled` (dimmed, no
   dispatch) and `hidden`. Anything richer stays inside the page.
5. **Validated at the boundary.** The shell accepts the message only from the iframe currently
   hosting that extension, keeps at most 10 keys, cuts labels to 8 characters, drops unknown
   fields, and ignores ids that aren't `[a-z0-9-]{1,24}`. Ten fits a Classic full view (12 keys
   less MAIN) with one to spare; split panes and small F-35 portals page the rest.

`ext-nav.js`'s `buildExtNavPlan` gains the merge step (pure, tested in `ext-nav.test.js`); the
shells only learn the `ext-keys` message and the `extkey:` dispatch.

## 2. Visibility

**Page side.** Both shells post `{ mfd: true, type: 'ext-visible', on }` to an extension's frame
whenever it is shown or hidden: page switch, split on/off, pane reassignment, the tab going to the
background (`visibilitychange`). The first message follows the frame's `load`.

**Plugin side.** `Api.IsPageOpen(string id)` — main thread, true while at least one connected
display shows the page in a frame or pane. The shell reports its shown extension pages with the
instance id it already has from the SSE `hello` (`cid`, the SOI instance registry). The core
keeps one set of open pages per instance and drops it when that instance's SSE connection closes,
so there is no heartbeat and no lease for an extension to run. There is no open/close callback:
an extension that reacts to the edges compares `IsPageOpen` against its last value in `Update()`.

## 3. Data delivery

1. **Ping slices.** Shells also forward an extension's slice from the no-aircraft ping
   (`TelemetrySource.onNoMission`), so a page stays live at the main menu, the spawn screen and
   after death. The message is the same `{ mfd: true, type: 'ext', data }`. This applies to every
   extension, with no opt-in flag; `extensions-api.md`'s note that pages see no change outside a
   mission is replaced, and each existing extension page (SRS, TAC, ATC, NOAutopilot) is checked
   for an assumption that an `ext` message means a mission is running.
2. **Events.** For each id in `/ext-manifest`, the shell's existing telemetry connection listens
   for `ext-<id>` and forwards it to that extension's frame as `{ mfd: true, type: 'ext-event',
   data }`. Only the event named exactly `ext-<id>` is relayed; other names stay reachable only to
   a page that opens its own stream.
3. **No second connection inside a shell.** With 1 and 2 in place, a page hosted by a shell needs
   no `fetch` polling and no own `EventSource`. Opened directly (`/ext/<id>` in a plain tab, no
   parent), `ext-page.js` opens one `/stream` itself and reads the same slice and event.

## 4. `ext-page.js`

A plain script at `/assets/shared/ext-page.js`, no dependencies, wrapping 1–3 so an extension
writes none of the transport:

```js
var ext = NoxExt.connect('noxmfd-chat', {
  onState:   function (data) { /* slice, from frame or ping */ },
  onEvent:   function (data) { /* ext-<id> event */ },
  onVisible: function (on)   { /* shown / hidden */ },
  onKey:     function (keyId) { /* bezel key pressed */ }
});
ext.setKeys([{ id: 'send', label: 'SEND', primary: true }]);
ext.send({ cmd: 'send', text: 'hello' });   // POST /ext/<id>/command, JSON
```

It replaces the "no generic browser command helper" limitation in `extensions-api.md`. Covered
by `ext-page.test.js` (message parsing, standalone fallback selection, key-list validation).

## 5. Payload size cap

`ExtensionRegistry.PublishSlice` and `PublishEvent` reject a value over 64 KiB of UTF-8, keep the previous value live and log one warning per extension, the same way an
invalid-JSON value is handled today. A slice is copied into every 10 Hz frame for every client, so
an unbounded slice (a full session history, for example) costs every display, not only the page
that uses it. xUnit test in `tools/tests/` beside the existing registry validation.

## 6. Conventions (docs only)

Added to `extensions-api.md`:

- **Plugin GUID.** An extension uses its own namespace for its BepInEx GUID and Harmony id, never
  `com.roque.*` or `com.noxmfd.*`, so logs and the plugin list don't present it as part of NOXMFD.
- **Colours.** `colors.css` tokens (via `theme.css`) are the supported way to colour an extension
  page; they follow the pilot's CFG > UI theme through `/colors-override.css`. Hard-coded colours
  don't.
- **LAN trust.** `/ext/<id>/command` is reachable by any device that can reach NOXMFD, with the
  same trust as NOXMFD's own `/command`. An extension whose commands act on other players (chat,
  messaging) should validate input and keep its actions within what the player could do in game.

## API version

`ApiVersion` 9 adds `IsPageOpen`. The shell messages and `ext-page.js`
carry no C# surface but ship in the same NOXMFD version, which an extension pins through
`BepInDependency` `MinimumVersion`.

## Out of scope

- Anything game-side (chat hooks, hiding native HUD elements): the core never touches game state
  for an extension.
- The in-game internal MFD (`InternalMFD/`), which does not host extension pages.
- Direct switching between two extension pages (still a trip through MAIN and EXT).

## Testing

- `ext-nav.test.js`: declared keys merge after MAIN, namespacing, caps, MAIN can't be removed.
- `layout-coverage.test.js` / `split-slots.test.js`: an extension with 10 keys places in Classic
  full, each Classic split arrangement, and F-35 portals, paging where needed.
- `ext-page.test.js`: as section 4.
- xUnit: size cap; per-instance open-page set cleared on disconnect.
- Browser (`hud-web` harness, a stub extension page): keys render and dispatch in both layouts and
  in each split pane; `ext-visible` on page switch, split toggle and tab hide.

Live-game checks: `IsPageOpen` flips with two displays open and one closed; ping slices reach the
page at the main menu, spawn screen and after death; the CHAT extension, ported to the kit, runs
with no `window.parent` access.

## Decisions

The four open questions of the first draft, settled before implementation:

1. **Key limits:** 10 keys, labels of at most 8 characters (section 1, item 5).
2. **Ping data:** forwarded to every extension page, no opt-in flag; existing extension pages are
   checked in the same change (section 3, item 1).
3. **Size cap:** 64 KiB of UTF-8 per slice or event (section 5).
4. **Open/close callback:** none; `IsPageOpen` only (section 2).
