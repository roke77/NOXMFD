# STAT — Squad status

Every pilot in your squad at a glance: who is flying what, how much fuel they have, and what they
have left to shoot. Only for the squad leader: while you lead a squad, the keys on this page and on
[SQD](sqd.md) read **MAIN / SQD / STAT**, with the page you're on lit.

![STAT page, one pilot's weapon list open](images/STAT.png)

## The list

Your own row comes first, then your squad in the order they joined. Each row shows:

- **PILOT** — their callsign and aircraft, or **NO AIRCRAFT** while they're out of a plane.
- **FUEL** — percent left. It turns amber under 30% and red under 15%.
- **A/A**, **A/G**, **BOMB** — air-to-air missiles, air-to-ground missiles and rockets, and bombs, as
  what's left out of what they carry full (`2/4`).
- **GUN** — rounds left, as a percentage.

A red `0` means that kind is used up. A dash means the pilot carries none, or, under FUEL, that there's
no recent report from them.

The **SQUAD** row at the bottom gives the squad's average fuel and its weapons added together. The line
at the top right counts how many of you are in the air.

**Tap a pilot** to list their weapons by name, including what has no column of its own, such as jammer
pods and cargo. Tap again to close it. On a small display the fuel bar and the full counts are left out
to fit; the weapon list still has them.

## How fresh it is

Weapons update within about a second. Each pilot reports their fuel every 5 seconds.

If you join a match after a squadmate has already fired, their missiles and bombs may show as full
until they rearm or respawn.

The page only shows information. **Cursor Zoom In/Out** scrolls it from the HOTAS, and the
[PAD cursor](keybinds.md#pad-cursor) can tap a row.
