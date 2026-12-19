#!/bin/sh
set -eu
cd "$(dirname "$0")"
glib-compile-schemas --strict --dry-run schemas
for file in *.js; do node --input-type=module --check < "$file"; done
zip -q -FS shell-refinements@shell-refinements.shell-extension.zip *.js metadata.json stylesheet.css schemas/*.xml LICENSE LICENSE-clipboard CREDITS.md
