# Shell Refinements
GNOME Shell 51 · GPL-3.0-only for the combined package.

* Appearance uses Just Perfection (upstream release 38) by Javad Rahmatzadeh (GPL-3.0-only). The entry point is adapted to apply only selected options. The API clears completed signal IDs. The adapted style rules use a separate namespace. https://gitlab.gnome.org/jrahmatzadeh/just-perfection
* Clipboard is adapted from Clipboard History (upstream release 3) by Manouchehr Ghalevand (GPL-2.0-or-later). It uses a dedicated local clipboard cache and adds deferred character grids, integrated preferences and revised styling. https://github.com/M-ghalevand/gnome-shell-extension-clipboard-history
* Touchpad scrolling uses the separately installed Wayland Scroll Factor executable and its existing GNOME integration. No new preload or service is installed.

## Project contributions

[siriusalt](https://github.com/siriusalt) defined the feature set, chose the interactions and defaults, tested the desktop workflow and identified issues across iterations. OpenAI Codex assisted by writing and adapting substantial portions of the implementation, running automated tests, reviewing code and packaging the extension.
