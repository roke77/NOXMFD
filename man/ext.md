# EXT

NO XMFD supports third-party extensions that add their own MFD pages. A separate BepInEx plugin
can declare a dependency on NO XMFD and register its own page at runtime, and it shows up
automatically under the **EXT** nav alongside NO XMFD's own pages. An extension's page can put
its own actions on the MFD keys after MAIN; they work like any other page's keys, in full view,
split panes and the F-35 layout. See [EXTENSIONS.md](../EXTENSIONS.md) for the full guide to building one.

![EXT page — no extensions installed](images/EXT.png)
