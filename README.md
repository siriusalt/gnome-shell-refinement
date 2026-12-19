# GNOME Shell Refinements

Small changes to GNOME Shell 51 for everyday desktop use. Choose individual features in Extensions → GNOME Shell Refinements → Settings.

- Switch panel menus with a click, set banner duration and customize Quick Settings.
- Manage display layouts, keep the screen awake and tune touchpad scrolling per app. Touchpad controls require the separate Wayland Scroll Factor (wsf) utility.
- Choose whether to reopen apps at sign-in. Restore saves app identifiers and asks before launching. Each app controls its own document recovery.
- Manage Flatpak background permissions with exceptions. These controls change portal permissions. They cannot guarantee that every background process exits.
- Search copied text and images, pin items and insert emoji, kaomoji and symbols. Scroll down through emoji categories or switch to Recents for the last 32 distinct emoji.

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

Disable overlapping extensions before enabling this one. To uninstall, run `gnome-extensions uninstall shell-refinements@shell-refinements`.

## Clipboard privacy

History is off by default. Enable it in preferences and click the panel icon. No shortcut is assigned by default. History can contain sensitive text and images, including passwords when apps fail to flag them. Files are stored locally without application-level encryption under `$XDG_CACHE_HOME/shell-refinements@shell-refinements` (normally under `~/.cache`). Remove pinned entries and clear unpinned history before uninstalling. Disabling the extension does not erase saved data. Character recents are stored separately in GSettings.

## Contributors and license

[siriusalt](https://github.com/siriusalt) designed the features and tested the desktop workflow. OpenAI Codex assisted with implementation, packaging and testing. See [credits](CREDITS.md) for upstream authors and [GPL-3.0](LICENSE) for the combined work.
