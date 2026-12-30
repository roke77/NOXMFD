# MAP — CFG

[MAP](map.md)'s own settings page, reached from MAP's CFG key. Refresh rates, pilot colors and
names, and how contact icons look.

## TLM

How often the game sends its main live data — own-ship state, weapons, RWR/MW, [TGT](tgt.md)
filters, and faction stats. Everything else on this mod's other pages rides this one rate, MAP
included. Defaults to 10 Hz. Higher rates cost more CPU/GPU and network bandwidth; lower rates
save it at the cost of smoothness and latency. Changes apply immediately and persist across restarts.

## CONTACTS

The [MAP](map.md)/[RDR](rdr.md)/HSD contact and pitbull-missile refresh rate, split off TLM since
full contact lists cost more per update than own-ship state does. Defaults to 4 Hz. Same
cost/smoothness tradeoff as TLM, and changes apply immediately and persist the same way.

## CALLSIGN COLORS

When ON, friendly aircraft on [MAP](map.md) flown by NOXMFD pilots who share your callsign show in
their own colors: **gold** for your flight (same callsign and flight number, e.g. PHANTOM 1-2 when
you're PHANTOM 1-1) and **blue** for your package (same callsign, any flight, e.g. PHANTOM 2-1). No
[squad](sqd.md) is needed. Your flight's gold takes priority over the squad's teal; your package's
blue doesn't. Gold and blue are the defaults; change them in the FLIGHT and PACKAGE rows of
[CFG > UI](ui.md). Needs your own callsign set in [SQD](sqd.md) — the page says so until you set
one.
Pilots not running NOXMFD are never colored, whatever their name. On by default; persists across
restarts.

## SHOW PLAYER NAMES

When ON, shows a pilot name label above every player-controlled aircraft on [MAP](map.md) —
friendly and enemy alike, wherever it's already visible as a contact. AI-flown aircraft never get
a label. Off by default; persists across restarts like the sliders above.

## CONTACT OPACITY

How solid contact icons are on [MAP](map.md), from 50% to 100%. Lower values let the map and other
icons show through. Your own aircraft, target boxes and missile warnings always stay solid. Defaults
to 100%. Changes show on MAP at once and persist across restarts, as do the two settings below.

## FILTERED CONTACTS

How contacts your [TGT](tgt.md) filters leave out look on MAP:

- **GAME** (default) — darker and slightly transparent, like the in-game map.
- **DARK** — much darker, for a cleaner picture of what you can target.
- **BRIGHT** — only slightly dimmed, easier to see.

## BLEND OVERLAPS

When ON, contacts that overlap shine through each other instead of the top one covering the rest.
Their colors mix where they overlap, so a friendly over an enemy shows in neither side's color
(green over red looks yellow). Works best over dark maps. Off by default.

To get a see-through look that keeps faction colors truer, leave this off and lower CONTACT OPACITY
instead.

## RESET TO DEFAULTS

Restores TLM to 10 Hz, CONTACTS to 4 Hz, CALLSIGN COLORS to on, SHOW PLAYER NAMES to off, CONTACT
OPACITY to 100%, FILTERED CONTACTS to GAME, and BLEND OVERLAPS to off.
