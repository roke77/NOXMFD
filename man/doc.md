# DOC

A kneeboard: cycle through your own reference images — airport diagrams, checklists, whatever you
keep on hand.

## Adding images

Drop `.png`, `.jpg`, or `.jpeg` files into the mod's own kneeboard folder
(`BepInEx/config/NOXMFD/kneeboard/`, created automatically as soon as the plugin loads). The index
lists whatever's in there, in filesystem order — nothing to configure in-game.

Reached from [MAIN](main.md) via **MD**, alongside [AKF](akf.md)/[MIS](mis.md)/[OBJ](obj.md)/
[BDF](bdf.md)/[PAL](bdf.md).

## Index

DOC opens on an index of every image file in the folder. Click a file name to open it, or move the
[PAD cursor](keybinds.md#pad-cursor) over one with the Cursor binds and press **Cursor Select**.
**Cursor Zoom In/Out** scrolls a long list, or a diagram taller than the page. An empty
folder shows **NO FILES** instead of a list. The keys are **MAIN** and the same six the other
mission-data pages have, so any of them is one press away.

![DOC index](images/DOC.png)

## Viewing an image

Three more keys appear while an image is open. In a split pane they take the place of the
mission-data keys, which come back with the index.

- **INDX** — back to the index.
- **NEXT / PREV** — cycle to the next/previous file in the folder, wrapping at either end.

The file's name shows at the top. The image scales to fit the page width; a taller diagram extends
the page rather than cropping — scroll to see the rest of it.

![DOC showing a quick reference card](images/DOC_1.png)
![DOC showing a VFR minimums chart](images/DOC_2.png)

The folder is re-read every time you open the index or press NEXT/PREV, so a file you add or remove
while playing shows up (or disappears) immediately, with no need to reopen the page.
