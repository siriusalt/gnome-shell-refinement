#!/bin/sh
# Runs all test parts at once, each in its own headless GNOME Shell with a
# temporary home, runtime directory and private buses. Never touches the real
# session, settings, clipboard, lock state or power state.
here=$(cd "$(dirname "$0")" && pwd) || exit 1
work=$(mktemp -d "${TMPDIR:-/tmp}/sr-test.XXXXXX") || exit 1
[ -n "$KEEP" ] || trap 'rm -rf "$work"' EXIT
for part in desktop clipboard previews gestures gesture-limits; do
    python3 -I "$here/session.py" "$here" "$work/$part" "$part" > "$work/$part.log" 2>&1 &
done
wait
status=0
for part in desktop clipboard previews gestures gesture-limits; do
    echo "== $part"
    grep -oE '(PASS|FAIL|INFO|ERROR) .*' "$work/$part.log"
    if grep -E 'point_index|GLib-CRITICAL|Clipboard History: could not (save the image|read image dimensions)|JS ERROR|Shell Refinements: |Clutter-CRITICAL|Gjs-CRITICAL|GLib-GObject-CRITICAL' "$work/$part.log"; then
        status=1
    fi
    grep -q 'INFO finished' "$work/$part.log" || { echo 'FAIL did not finish'; tail -25 "$work/$part.log"; status=1; }
    grep -qE '(FAIL|ERROR) ' "$work/$part.log" && status=1
done
exit $status
