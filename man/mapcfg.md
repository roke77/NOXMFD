# MAP — CFG

[MAP](map.md)'s own settings page, reached from MAP's CFG key. Two live-adjustable sliders and two
toggles.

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

## RESET TO DEFAULT

Restores TLM to 10 Hz, CONTACTS to 4 Hz, CALLSIGN COLORS to on, and SHOW PLAYER NAMES to off.
