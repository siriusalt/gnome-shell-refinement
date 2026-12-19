# Shell Refinements

An independent extension for GNOME Shell 51. Choose individual features in Extensions → Shell Refinements → Settings.

- Switch panel menus with a click, set banner duration and customize Quick Settings.
- Manage layouts for a laptop and one external monitor, keep the screen awake and tune touchpad scrolling per app. Touchpad controls require the separate Wayland Scroll Factor (wsf) utility.
- Choose whether to reopen apps at sign-in. Restore saves app identifiers and workspace positions and asks before launching. Each app controls its own document recovery.
- Manage Flatpak background permissions with exceptions. These controls change portal permissions. They cannot guarantee that every background process exits.
- Search copied text and images, pin items and insert emoji, kaomoji and symbols. Scroll down through emoji categories or switch to Recents for the last 32 distinct emoji.

## Known issue

Apps reopen after sign-in, but windows may all appear on a single workspace. Workspace placement is experimental.

## Install from source

Use GNOME Shell 51 with Node.js, GLib development tools, zip and the GNOME Extensions CLI. From this repository run

```sh
sh build.sh
gnome-extensions install shell-refinements@shell-refinements.shell-extension.zip
```

Sign out and back in, then run

```sh
gnome-extensions enable shell-refinements@shell-refinements
gnome-extensions prefs shell-refinements@shell-refinements
```

Turn off background blocking and wait for permission restoration before uninstalling. Disable overlapping extensions before enabling this one. To uninstall, run `gnome-extensions uninstall shell-refinements@shell-refinements`.

## Clipboard privacy

History is off by default. Enable it in preferences and click the panel icon. No shortcut is assigned by default. History can contain sensitive text and images, including passwords when apps fail to flag them. Files are stored locally without application-level encryption under `$XDG_CACHE_HOME/shell-refinements@shell-refinements` (normally under `~/.cache`). New captures skip text over 131,072 UTF-16 code units and images over 16 MiB. Remove pinned entries and clear unpinned history before uninstalling. Disabling the extension does not erase saved data. Character recents are stored separately in GSettings.

## Contributors and license

[siriusalt](https://github.com/siriusalt) led product design, specified the desktop behavior, tested changes and guided revisions. OpenAI Codex assisted with implementation, debugging, automated tests and packaging. See [credits](CREDITS.md) for development and upstream contributions. The combined work uses [GPL-3.0-only](LICENSE).

## Verification

Run `gjs -m tests/check.js` for offline checks of display plans, settings validation and Flatpak permission restoration. The tests use simulated data and do not apply display settings or change permissions. Run `sh build.sh` to check JavaScript syntax, validate the schema and build the extension. The archive excludes tests and build tools.
