# LYT

NO XMFD can render in more than one shell layout — a different frame, navigation, and split model
over the same pages. Two are supported for now: **CLASSIC** and **F-35**.

## CLASSIC

The metallic bezel layout. A single active page fills the screen, or splits into two panes,
framed by dedicated bezel buttons — function controls along the top, layout presets along the
bottom.

**Function controls (top):**

- **HIDE** — hide the bezel so the screen fills the viewport.
- **FULL** — fullscreen toggle.
- **WAKE** — keep the screen from sleeping while NO XMFD is open. Off by default; lights amber
  while on. The preference is remembered by the browser and reapplies after a reload. If the
  device can't be kept awake at all, the key turns itself back off and **WAKE LOCK FAILED**
  briefly appears in the corner of the screen.
- **PIN** — pin the current layout: the split (or full view) and the page in every pane. **PINNED**
  shows in the corner while the screen matches it; press PIN again there to unpin. A full-view MAIN
  can't be pinned.
- **SWAP** — switch to the pinned layout, and back to the one you left on the next press.

**Layout presets (bottom):**

- **F_VIEW** — single page, full screen.
- **H_SPLIT** — top/bottom split.
- **V_SPLIT** — left/right split.
- **V_WIDE_SPLIT_L** — left/right split, 2:1, wide pane on the left.
- **V_WIDE_SPLIT_R** — left/right split, 2:1, wide pane on the right.

Each browser window keeps its own split, pages and PIN: a reload brings back what that window
showed, and a new window starts on a full-view MAIN.

![V_SPLIT (left) and H_SPLIT (right)](images/H_V_SPLIT.png)

![V_WIDE_SPLIT_L](images/V_WIDE_SPLIT.png)

## F-35

A borderless, touch-driven layout modelled on the real F-35's panoramic cockpit display: there
are no bezel keys — the navigation labels are drawn on the glass and tapped directly, and the
screen divides into side-by-side portals, each an independent MFD, that you merge and split with
corner grips. Each portal keeps a narrow column of glass beside its page for the labels, so they
never cover what the page shows; the grips sit at the bottom of those columns. MAP, TGP, RWR, FCR
and HSD are the exception: the map, the camera feed and the scopes fill the whole portal and their
labels sit on top. The leftmost portal's bottom-left grip, a triangle with **»** inside, expands
it over the whole glass as one big MFD; a grip in the bottom-right corner, pointing back with
**«**, restores the portals it covered, each on the page it had.

The tab with an arrow at the foot of each portal splits it into an upper and a lower pane, each with
its own page and labels: put ADI in the upper one to bring it closer to your line of sight. Tap the tab
again to collapse the lower pane; the upper one stays. The lower pane opens on MAIN the first time,
then on the page it last showed. Merging or expanding a portal takes its lower pane along. On a screen
too short for two panes, like a phone in landscape, the tab is hidden.

A fixed
strip across the top carries the **NO XMFD** wordmark with the connection address and status under
it (left), up to four widgets (middle), and **MENU** (right). MENU drops down the layout controls —
**SAVE LAYOUT** and **LOAD LAYOUT** (see [Save/Load Layout](#saveload-layout)), **PIN** and **SWAP** —
then **EDIT STRIP**, **KEEP AWAKE** (same as CLASSIC's WAKE key above; lit while on) and
**FULLSCREEN**. Tap one, or tap anywhere else to close it.

- **PIN** — pin the glass as it is: how the portals are merged and split and the page in each. PIN is lit in
  the menu while the glass matches it; press PIN again there to unpin. A glass
  showing nothing but MAIN can't be pinned.
- **SWAP** — switch to the pinned glass, and back to the one you left on the next press. Grayed out
  with nothing pinned.

The pin is saved with a layout and kept across a reload, as on CLASSIC. The strip's connection status
turns red when the connection drops, see [MAIN's Connection status](main.md#connection-status).

### Editing the top strip

The middle of the strip has four slots, each holding one widget you choose; the left and right
blocks are fixed. Each widget takes the width it needs, spread evenly across the strip; if they
don't all fit, THRL / FUEL and RPM / HEAT narrow first, then the right-most widget is cut off and
the row scrolls sideways (hover the strip for its scrollbar). The strip is always just tall enough
for its contents, on a phone in landscape or a big screen. A new window starts with THRL / FUEL and
the avionics flags. Tap **MENU** → **EDIT STRIP** to edit (MENU turns amber while you do): all four slots show, each with a dashed box.

- An empty slot shows **+** in the middle — tap it to pick a widget for that slot:
  - **THRL / FUEL** — the throttle and fuel gauges;
  - **RPM / HEAT** — the engine RPM and heat gauges; HEAT's bar takes the cockpit IR gauge's colour,
    as on AVN;
  - **AVIONICS FLAGS** — the eight avionics flags, each a toggle button: its name, a lamp and its
    icon, the lamp and icon lit green when on (GEAR red when down). Tap one to toggle it, as on AVN;
  - **WPN MODES** — the selected weapon's name, its ammo gauge (as on WPN: a mark per round, or a
    bar for the cannon) and its round count, red when it's out; then two switches, **MASTER**
    (SAFE / ARM) and **MODE** (A/A / ALL / A/G). Tap a
    switch to step it to the next state to the right; from the last it goes back to the first. The
    lit state is the game's: SAFE red, ARM green, the mode amber;
  - **MASTER MODES** — the five [master modes](#master-mode), each a button with its name, a lamp and its
    number. Tap one to apply it. The active one is lit, and an empty one shows **EMPTY** and does nothing;
  - **FLIGHT DATA** — **ALT**, **R-ALT**, **TAS**, **HDG**, **V/S**, **G** and **MACH**, in the
    game's units;
  - **CLOCKS** — local time, mission time and mission elapsed (the mission clocks read `--` in
    multiplayer);
  - **NUCLEAR / FUNDS** — the mission's nuclear level (**CONVENTIONAL**, **TACTICAL** or
    **STRATEGIC**, as on MIS) and your own money for aircraft, not your faction's. Both work in multiplayer.
  - **LAYOUT CONTROLS** — **SAVE**, **LOAD**, **PIN** and **SWAP**, the same four controls as in MENU, one
    tap away. PIN is lit while the glass matches the pin, and SWAP is grayed out with nothing pinned.

  A widget already in another slot isn't offered.
- A filled slot shows **✕** in its top-right corner — tap it to empty the slot. The other widgets
  stay where they are.

Tap **MENU** → **EDIT STRIP** again to finish; empty slots then take no space. While editing, the
flags don't toggle, master modes don't load and the layout controls do nothing; everything in MENU keeps
working. **SAVE** stores the strip with the layout, so each saved F-35 layout can carry its own strip; a
layout saved before the strip was editable leaves it as it is.

Each browser window keeps its own portals and strip: a reload brings back what that window showed,
and a new window starts with four MAIN portals and the strip's default THRL / FUEL and avionics
flags.

![F-35 layout — MAIN](images/F-35%20MAIN.png)

![F-35 layout — 1-2-1 portal split](images/F-35%201-2-1.png)

![F-35 layout — 2-2 portal split](images/F-35%202-2.png)

## The LYT page

**LYT** (MAIN → **CFG** → **LYT**) is the layout manager, the same page in either layout: full view
on CLASSIC, in the portal you open it from on F-35. Its labels are **MAIN** (back to MAIN) and the
CFG switch to **HUD**, **KEY**, **[SET](settings.md)** and **[UI](ui.md)**. The button in the top-right
corner is [this screen's name](#screen-names). Below it, the page has four parts:

- **MASTER MODES** — five cards that set up every screen at once, see [Master Mode](#master-mode).
- **VIEW** — the two layouts as cards, the one you are on lit. Tap the other to switch to it, or
  the lit one to go back to MAIN.
- **KEYBINDS** — the **SAVE** and **LOAD** layout keys. Click a box, then press the key you want
  (Esc cancels, Delete clears). One line under it reminds you how saving works.
- **SAVED** — the saved layouts of the layout you are on, one row each, in the order they were saved. A row shows its number,
  a small picture of the split (or F-35 portals) with the page in each pane, its name, and which split
  it is (on F-35, how many portals and lower panes). The first
  five rows carry a **Layout 1-5** key box, and empty slots show as dashed **EMPTY** rows. A pane the
  layout leaves out of the SOI rotation is drawn gray in the picture. Each row also has:
  - a **key box** — click it, then press a key *or* a joystick button; a slot holds one or the other.
    This is the same setting as [KEY's Layout Presets](keybinds.md#layout-presets): pressing it loads
    whichever layout is in that position;
  - **✎** — edit the layout's name and choose which of its panes stay in the
    [SOI](keybinds.md#sensor-of-interest-soi) rotation (one lit toggle per pane, or one for a full view);
  - **×** — delete it, after asking (the ones below move up a slot);
  - **LOAD** — apply it now.

![The LYT page](images/LYT.png)

## Master Mode

A master mode sets everything up with one press: the layout on each of your screens, the
[HUD filters](hud.md#presets), the [target filters](tgt.md#presets) and the combat mode (ALL, A/A or
A/G). There are five, each with its own key or joystick button.

It is made from things you have already saved, so save those first: a [layout](#saveload-layout) for each
screen, and the HUD and TGT presets you want to use.

On the LYT page:

- **Tap a card** to apply that master mode. The active one is lit. Tap it again to undo whatever you have
  changed by hand since.
- **Hold a card** (or right-click it) to edit it:
  - a **name** (capitals, numbers and special characters, no spaces), and a **key** or joystick button. The same setting is on
    [KEY](keybinds.md#master-modes);
  - **SCREENS** — one row per screen, with the layouts it can load. A row shows whether the screen is
    connected, and offers only the layouts saved in the view that screen is on, CLASSIC or F-35;
  - **PRESETS** — a HUD preset, a TGT preset and a combat mode;
  - **CLEAR** empties the card, **SAVE** keeps your changes. Saving doesn't apply the master mode.

**AS IS** leaves that part alone: the screen, the filters or the combat mode stay the way they are.

![Editing a master mode](images/LYT_MASTER_MODE.png)

Good to know:

- A screen you connect or open later comes up in the active master mode. A reload keeps what the screen
  was showing.
- After a respawn, the filters and the combat mode of the active master mode are applied again. The
  screens stay as they are.
- A master mode never switches a screen between CLASSIC and F-35. If its layout belongs to the other view,
  or was deleted (**MISSING** in the editor), the screen stays as it is.
- An F-35 layout also brings the [top strip](#editing-the-top-strip) it was saved with. To keep the
  **MASTER MODES** widget there in every master mode, load each of those layouts, add the widget, and
  **REPLACE** the layout with [Save Layout](#saveload-layout).
- A master mode's HUD preset wins over **HUD By Mode**.
- While TGT's **HUD** button is on, the target filters follow the HUD filters, so a master mode that
  changes the HUD filters also changes the target filters.
- No master mode is active when the game starts.

### Screen names

Master modes tell your screens apart by name. A new screen is named **MFD-1**, **MFD-2** and so on. Tap
the name in the top-right corner of the LYT page to change it, for example to LEFT or TABLET. The same characters are allowed as in a master mode's name. Master modes
that use the old name follow the change.

A tablet or phone remembers its name. If you open **two or more windows in the same browser** on one PC,
give each its own bookmark, or they can swap names the next time you open them: the naming window shows the
address to bookmark, with a **COPY** button. After renaming a screen, bookmark it again.

![Naming a screen](images/LYT_SCREEN_NAME.png)

## Save/Load Layout

Save the current arrangement — the split (or F-35 portal arrangement) and which page each pane or
portal shows — under a name, and load it back later. Saved layouts are kept on the game PC and
shared by every connected browser.

**CLASSIC**

- **Save Layout** key — set the screen up the way you want it, then press the key. A form opens:
  - a name;
  - a key for the layout (a keyboard key or chord);
  - **Include in SOI rotation** — one lit toggle per pane of the current screen (or **FULL VIEW**),
    starting from what is selected now;
  - your saved layouts and **NEW LAYOUT**, which is selected, and the green button reads **SAVE**. Pick a
    saved layout instead and it reads **REPLACE** — the current screen replaces that layout, which keeps
    its Layout key and its place in your master modes. Its name is filled in unless you typed one.

  You can save as many layouts as you like. Only the first five can have a key.
- **Load Layout** key — opens the same **SAVED** rows as the LYT page: set keys, edit, delete, or **LOAD**.

![Save Layout](images/LYT_SAVE.png)

![Load Layout](images/LYT_LOAD.png)

**F-35** — the keys, **SAVE LAYOUT** / **LOAD LAYOUT** in the strip's MENU, or its LAYOUT CONTROLS widget:

- **Save Layout** — the same form as CLASSIC's, with one SOI toggle per portal and lower pane. The top strip is
  saved with the layout.
- **Load Layout** — lists every saved layout; pick one to apply it. A pencil renames and an × deletes, after asking.
  Above the list, one checkbox per portal or lower pane ("Include portal N in SOI") removes it from
  [SOI Next/Prev](keybinds.md#sensor-of-interest-soi)'s cycle on this display. A layout whose portals
  were set when saving it, or on the LYT page's **✎**, applies those SOI choices when loaded.

Each view keeps its own list, and **Layout 1-5** load the 1st-5th in the list of the view the browser
shows. Both keys are configured on the LYT page or on [KEY](keybinds.md#layout); they are keyboard-only
and apply to every connected browser.
