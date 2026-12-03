# ENG

Engines and fuel, part of the **AVN** (Avionics) hub.

![ENG page on a twin-engine aircraft](images/ENG_2.png)

## Engine cards

One card per engine, ordered left to right as they sit on the aircraft: **L ENG** / **R ENG** on a
twin, **ENG** on a single-engine aircraft, **ENG 1**, **ENG 2**… on three or more.

![ENG page on a single-engine aircraft](images/ENG_1.png)

With more than two a side, the cards sit two abreast. Aircraft whose turbines drive propellers (the
Tarantula) list the propellers too, numbered on their own: **PROP 1**, **PROP 2**… A propeller card
shows its thrust as a number in kN, and HP reads `--`.

![ENG page on the Tarantula: four engines and four propellers](images/ENG_8.png)

- **RPM** dial.
- **THR** dial in kN, or **PWR** in kW on helicopters, whose engines drive the rotor rather than
  push.
- **HP** tape: the engine's own health. Shows `--` on engine types the game doesn't rate.
- Status tag: **OK**, **FAULT** (amber: the engine has taken damage) or **INOP** (red: the engine
  is out). An engine blown off the aircraft keeps its card, reading INOP.

## Throttle and heat

Between the cards:

- **THRL**: a throttle lever. On aircraft with afterburner, the orange zone above the **MIL**
  detent is reheat, and the readout below shows **AB** in red while you're in it.
- **HEAT**: your IR heat signature, coloured like the game's own IR gauge.

## Fuel

- **FUEL** dial: fuel left across all tanks, with the mass under it.
- One bar per tank, tagged **LEAK** (amber) when punctured and **FIRE** (red) when burning.
- **BURN**: fuel used per minute, measured from how fast your total fuel drops, so a leak counts.
- **ENDURANCE**: time until empty at the current burn, h:mm.
- **RANGE**: distance you'd cover in that time at your current ground speed.

Burn, endurance and range read `--` for the first second or so after spawning or refuelling,
then settle within about ten seconds of a throttle change. Range shows `--` while you're taxiing
or parked. Units follow the game's Imperial/Metric setting.

## F-35 layout

The F-35 layout draws ENG in a minimal ECAM style: the same cards, lever and fuel band, with open
dials whose value sits in a box beside them. The RPM dials add a cyan circle showing where the
throttle is set, the afterburner zone of the lever is red, and the **FUEL** dial boxes the mass,
with the percentage of full capacity under it.

In a narrow portal (one of four side by side on a tablet), the engine cards share the top row and
the throttle and heat sit under them, and the **HP** tapes lie flat under the dials.
