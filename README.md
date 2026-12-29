# Shell Refinements

A collection of everyday features for **GNOME Shell 51**.

## Why I built it

I love GNOME. I like how the desktop looks, how it works, and how little gets in the way. I built Shell Refinements for one reason. I wanted a few everyday features I missed while keeping the GNOME experience I already enjoyed.

I used to have about five extensions installed for those small conveniences. After a new GNOME release, some were ready right away while others needed more time. That could leave parts of my daily routine on hold.

Shell Refinements brings those features together so I can maintain and test them as a group. My guiding principle is to keep GNOME familiar. Each feature should solve a practical problem, fit naturally into the existing interface and leave the usual GNOME workflow intact.

## Feature guide

Open **Extensions → Shell Refinements → Settings** to choose what you want to use.

### Desktop and top bar

- **App sorting** keeps top-level apps and folders in alphabetical order, including new installs. Favorites and items inside folders keep their existing order. Turn sorting off to use your saved layout.
- **Click to switch menus** lets you click directly from one open top-bar menu to another. Passing the pointer over a neighboring icon leaves the current menu open.
- **Hot bottom edge** opens or closes Activities when you push against the bottom of the screen. Set the pressure in Desktop preferences. It pauses during full-screen use and dragging.
- **Notifications** lets you choose where banners appear, set how long they stay visible and quiet routine app-ready banners. Critical alerts stay visible. Silenced app-ready alerts remain in the notification list.
- **Appearance and audio** offer controls for Dash icon size, volume and brightness pop-up position, and which indicators, tiles or audio devices appear. Hiding an audio device from Quick Settings still leaves it available to apps.
- **Always show Log Out** keeps the action visible in the power menu on single-user systems.

### Clipboard and character picker

Enable **Utilities → Clipboard → Clipboard history**, then click the clipboard icon in the top bar. The panel has tabs across the top, a search field below them, and a scrolling results area.

- **Text** shows saved text. Search for words from an earlier copy and click the row to paste it into the focused app.
- **Images** shows thumbnails with their original proportions, a timestamp and dimensions when available. Search by date, format or dimensions and click an image to paste it.
- Use **All** or **Pinned** to switch views. Click the star on a row to keep it beyond the history limit. Unpin it to make it eligible for deletion. The clear action only removes unpinned items from the active history tab.
- **Emoji** browses Unicode Emoji 18.0 offline. Pick a category, use the arrows for more results, or search across categories by name, flag or keyword. People & Body has skin-tone choices. The clock opens recently used emoji.
- **Kaomoji** and **Symbols** provide searchable character lists. Selecting a character on any picker tab closes the panel and pastes it into the focused app.
- **Shell Refinements…** at the bottom opens Settings. There you can turn image capture off, set the unpinned history limit, or choose **Ctrl+Shift+V** or **Ctrl+V** for text pasting in recognized terminals.

#### Set a clipboard shortcut

GNOME requires clipboard shortcuts to start unassigned. Each user enables their own shortcut manually in Settings. [GNOME clipboard review rules](https://gjs.guide/extensions/review-guidelines/review-guidelines.html#clipboard-access-must-be-declared)

1. Open **Extensions → Shell Refinements → Settings → Utilities → Clipboard** and turn on **Clipboard history**.
2. Click **Clipboard shortcut**. Choose **Use Super + .** (the period key), or press your own combination with Super, Ctrl or Alt and click **Set shortcut**. Escape cancels.
3. Check the status under the shortcut. **Active** means GNOME registered it. Press it once to open the panel and again to close it. **Unavailable** means GNOME could not register it. Reopen the picker and try another combination.
4. To remove the binding, open the picker and choose **Clear shortcut**. You can still open the panel from the top bar.

GNOME often uses Super + V for notifications. Some system shortcuts can trigger their usual action before the picker receives them. Check the combination shown before saving. The separate **Terminal paste shortcut** controls how text is inserted after choosing an entry.

### Quick Settings and utilities

- **Keep Awake.** Click the tile to prevent automatic sleep during a long task. Use its arrow menu to select a timer or an indefinite session. The screen can still lock while the job runs. Enable **Keep screen unlocked** to hold off idle locking as well. Optional full-screen and media modes keep the screen on while active. Lid behavior follows your system configuration.
- **Displays.** Select laptop only, monitor only, duplicate or extend from the Displays tile. Under Settings → Displays, configure resolution, refresh rate, scale and HDR where supported. Use **Undo display change** from the tile menu or enable restoration when a monitor reconnects.
- **Three-finger app switching.** GNOME uses three-finger and four-finger swipes for the same thing. Turn on **Touchpad → App switching → Switch apps with three fingers** to give each its own job.
  - Slide three fingers left or right to open GNOME's own app switcher, keep sliding to choose an app, then lift to switch. Resting your fingers keeps it open.
  - A quick flick to the right returns to the previous app, like tapping Alt+Tab. A flick to the left picks the last app in the list, like Shift+Alt+Tab.
  - To stay where you are, press Escape or slide back to the first app and lift.
  - Four fingers still switch workspaces, and swiping up or down still opens the overview. Inside the overview, three fingers switch workspaces as usual.
  - **Swipe distance per app** sets how far to slide for each app. Lower values need less movement.
  - This option is off by default. It is new in the source and not yet in the 6.2.0 download. To try it now, [install from source](#install-from-source).
- **Touchpad scrolling.** Set global or per-app two-finger scroll factors for both axes. This option uses the separately installed Wayland Scroll Factor helper. [Wayland Scroll Factor](https://github.com/daniel-g-carrasco/wayland-scroll-factor)
- **Flatpak.** Enable background blocking in Utilities, then expand the exceptions list to allow selected apps. Turn blocking off to restore prior permissions. These are portal permissions. Some apps can still run background processes.

## Quick Install

On GNOME Shell 51, paste this command into your terminal.

```sh
(
  set -e
  installer=$(mktemp)
  trap 'rm -f "$installer"' EXIT
  curl -fsSL https://raw.githubusercontent.com/siriusalt/gnome-shell-refinement/a0465ad860092dbe744004b77fb943d5fb8f8cb9/install.sh -o "$installer"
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

Run `sh build.sh` to check JavaScript syntax, validate the schema and build the ZIP. Run `gjs -m tests/check.js` for offline display, settings and Flatpak checks. After building, run `sh tests/run.sh` on GNOME Shell 51 with Python, PyGObject, dbus-broker and a C compiler to test the packaged extension in isolated headless sessions with synthetic clipboard data.

## Project and license

Maintained by [siriusalt](https://github.com/siriusalt). See [credits](CREDITS.md) for upstream authors and data sources. The combined extension is distributed under [GPL-3.0-only](LICENSE).
