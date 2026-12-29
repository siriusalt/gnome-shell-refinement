# Shell Refinements

Shell Refinements for GNOME Shell 51 is distributed under **GPL-3.0-only**. See [LICENSE](LICENSE) for the full terms and warranty disclaimer. The package includes modified work from the following projects. Original notices and the licenses for those portions are retained.

## Adapted code

- [Just Perfection](https://gitlab.gnome.org/jrahmatzadeh/just-perfection), [release 38](https://extensions.gnome.org/review/79677/), © 2020–2026 Javad Rahmatzadeh, GPL-3.0-only. In December 2026 Shell Refinements adapted the entry point and selected API methods in `appearance.js` and `appearance-api.js`, scoped rules in `stylesheet.css`, and changed how settings, original UI state and Quick Settings signals are managed.
- [Clipboard History](https://github.com/M-ghalevand/gnome-shell-extension-clipboard-history), [release 3](https://extensions.gnome.org/review/77441/), © 2025 Manouchehr Ghalevand, GPL-2.0-or-later. See [LICENSE-clipboard](LICENSE-clipboard). Shell Refinements uses the GPLv3 option for the combined work. In December 2026 we adapted the watcher, history, panel, character picker, paste code and styling in `clipboard.js` and `stylesheet.css`. The combined schema retains the upstream keys `toggle-shortcut`, `max-history-size` and `enable-image-support`. Changes include opt-in capture, private storage and recovery, pinned-item protection, screenshot previews and reflinks, terminal shortcuts and integrated preferences.

## Data and integrations

- [Unicode Emoji 18.0](https://www.unicode.org/Public/18.0.0/emoji/emoji-test.txt), © 1991–2026 Unicode, Inc., [Unicode License v3](LICENSE-unicode). The bundled `emoji.json` contains sequences, names, groups and subgroups extracted from the Unicode test data. The extension relies on installed fonts to render emoji.
- [GNOME Shell](https://gitlab.gnome.org/GNOME/gnome-shell) provides the desktop interfaces, screenshot naming conventions and virtual keyboard behavior used here.
- [Wayland Scroll Factor](https://github.com/daniel-g-carrasco/wayland-scroll-factor) is an optional, separately installed helper for touchpad scrolling. The extension also uses the system Flatpak command for app discovery and GNU Coreutils `cp` for optional screenshot reflinks. No helper executables are included.

## Project contributions

[siriusalt](https://github.com/siriusalt) defined the features, interactions and defaults, tested the desktop workflow and identified issues across iterations.

Shell Refinements integrates the features in one preferences window. Project-specific work includes app sorting, panel menu switching, notification timing, the hot edge, audio-device filtering, Keep Awake, display profiles, Flatpak permissions, per-app scrolling, the offline emoji browser and screenshot matching.
