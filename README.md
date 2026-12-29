# Shell Refinements

A collection of everyday features for **GNOME Shell 51**.

## Why I built it

I love GNOME. I like how the desktop looks, how it works, and how little gets in the way. I built Shell Refinements for one reason. I wanted a few everyday features I missed while keeping the GNOME experience I already enjoyed.

I used to have about five extensions installed for those small conveniences. After a new GNOME release, some were ready right away while others needed more time. That could leave parts of my daily routine on hold.

Shell Refinements brings those features together so I can maintain and test them as a group. My guiding principle is to keep GNOME familiar. Each feature should solve a practical problem, fit naturally into the existing interface and leave the usual GNOME workflow intact.

## What it does

- **Desktop** — Keep newly installed apps in alphabetical order, switch panel menus with a click and open the overview from the bottom edge. Turn sorting off to return to your saved layout.
- **Notifications and audio** — Set banner timing and position, quiet routine app-ready alerts and hide unused audio devices.
- **Keep Awake** — Pause automatic sleep for long jobs while allowing the screen to lock. Keeping the screen unlocked is a separate option.
- **Displays** — Switch between laptop, external monitor, mirrored and extended layouts for a two-screen setup.
- **Clipboard** — Search text and image history, pin frequently used items and insert emoji, kaomoji or symbols. The Unicode 18.0 emoji picker works offline.
- **Touchpad** — Set scroll speed per app with the separately installed [Wayland Scroll Factor](https://github.com/daniel-g-carrasco/wayland-scroll-factor).
- **Flatpak** — Manage background permissions and allow exceptions. Portal permissions cannot guarantee that every background process exits.

## Quick Install

On GNOME Shell 51, paste this command into your terminal.

```sh
(
  set -e
  installer=$(mktemp)
  trap 'rm -f "$installer"' EXIT
  curl -fsSL https://raw.githubusercontent.com/siriusalt/gnome-shell-refinement/v6.1.0/install.sh -o "$installer"
  sh "$installer"
)
```

The installer downloads the release ZIP and checks its SHA-256 checksum before installing for your user account. To replace an existing copy, use `sh "$installer" --upgrade` in the command above. Updates keep settings and pinned clipboard items. The installer tells you if you need to sign out and back in.

You can also download the ZIP from [GitHub Releases](https://github.com/siriusalt/gnome-shell-refinement/releases) and run `gnome-extensions install <path-to-zip>`.

## Feedback

- [Report a bug](https://github.com/siriusalt/gnome-shell-refinement/issues/new?title=Bug%3A%20). Include your GNOME Shell version and steps to reproduce it.
- [Suggest a feature](https://github.com/siriusalt/gnome-shell-refinement/issues/new?title=Feature%3A%20). Describe the desktop task it would help with.
- [Share your experience](https://github.com/siriusalt/gnome-shell-refinement/issues/new?title=Feedback%3A%20). Tell us what worked and what got in your way.

## Install from source

Use GNOME Shell 51 with Node.js, GLib schema tools, zip and the GNOME Extensions CLI. From the repository directory run

```sh
sh build.sh
gnome-extensions install shell-refinements@shell-refinements.shell-extension.zip
```

Sign out and back in, then run

```sh
gnome-extensions enable shell-refinements@shell-refinements
gnome-extensions prefs shell-refinements@shell-refinements
```

Choose features in Extensions → Shell Refinements → Settings. Disable overlapping extensions to avoid conflicts. Before uninstalling, turn off Flatpak background blocking and wait for permission restoration.

## Clipboard privacy

History is off by default and has no default shortcut. When enabled, the extension listens for changes to the regular clipboard. It ignores primary selections and skips copies marked with the KDE password-manager hint. Apps can copy sensitive information without that hint. Selecting an entry or character puts it on the clipboard and sends a paste shortcut to the focused app. Monitoring stops while the screen is locked.

History is stored locally without encryption in `$XDG_DATA_HOME/shell-refinements@shell-refinements` (usually under `~/.local/share`). The extension does not upload clipboard data. Older installations may also have a copy under `~/.cache`. Disabling history leaves saved items intact. Character recents are stored in GSettings.

New captures skip text over 131,072 UTF-16 code units and images over 16 MiB. Pins are exempt from the history limit. On compatible filesystems, matching GNOME screenshots can share disk blocks with private clipboard images through copy-on-write. Editing or deleting one leaves the other intact.

## Testing

Run `sh build.sh` to check JavaScript syntax, validate the schema and build the ZIP. Run `gjs -m tests/check.js` for offline display, settings and Flatpak checks. After building, run `sh tests/run.sh` on GNOME Shell 51 with Python, PyGObject and dbus-broker to test the packaged extension in isolated headless sessions with synthetic clipboard data.

## Project and license

Maintained by [siriusalt](https://github.com/siriusalt). See [credits](CREDITS.md) for upstream authors and data sources. The combined extension is distributed under [GPL-3.0-only](LICENSE).
