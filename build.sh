#!/bin/sh
set -eu
cd "$(dirname "$0")"
glib-compile-schemas --strict --dry-run schemas
set -- appearance-api.js appearance.js background.js clipboard.js emoji.js extension.js \
    gestures.js monitors.js preferences-data.js prefs.js scroll.js subprocess.js tiles.js
for file do
    node --input-type=module --check < "$file"
done
zip -q -FS shell-refinements@shell-refinements.shell-extension.zip "$@" \
    metadata.json emoji.json stylesheet.css schemas/org.gnome.shell.extensions.shell-refinements.gschema.xml \
    LICENSE LICENSE-clipboard LICENSE-unicode CREDITS.md
