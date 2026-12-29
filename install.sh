#!/bin/sh
set -eu

version=v6.3.0
uuid=shell-refinements@shell-refinements
package=$uuid.shell-extension.zip
release=https://github.com/siriusalt/gnome-shell-refinement/releases/download/$version

for command in gnome-shell gnome-extensions curl sha256sum; do
    command -v "$command" >/dev/null 2>&1 || {
        printf 'Required command missing: %s\n' "$command" >&2
        exit 1
    }
done
case "$(LC_ALL=C gnome-shell --version)" in
    'GNOME Shell 51'|'GNOME Shell 51.'*) ;;
    *) printf '%s\n' 'Shell Refinements requires GNOME Shell 51.' >&2; exit 1 ;;
esac

case "${1:-}" in
    '') set -- ;;
    --upgrade) set -- --force ;;
    *) printf '%s\n' 'Usage: sh install.sh [--upgrade]' >&2; exit 1 ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
cd "$work"
curl -fsSL --retry 2 -o "$package" "$release/$package"
curl -fsSL --retry 2 -o "$package.sha256" "$release/$package.sha256"
sha256sum --check --strict "$package.sha256"
gnome-extensions install "$@" "$package"

if gnome-extensions enable "$uuid" 2>/dev/null; then
    printf '%s\n' 'Shell Refinements is installed and enabled. If it does not appear, sign out and back in.'
else
    printf '%s\n' 'Shell Refinements is installed. Sign out and back in, then enable it in Extensions.'
fi
