#!/usr/bin/env bash
# Tests the portable Linux program in a virtual display: open a file, type,
# save with Ctrl+S, make a PDF with Ctrl+P through the zenity save dialog.
set -uo pipefail
bin="$1"; fixture="$2"; out="$3"
mkdir -p "$out"
work="${RUNNER_TEMP:-/tmp}/pmdtest"; mkdir -p "$work"
doc="$work/faktura.pmd"; cp "$fixture" "$doc"
before=$(sha1sum "$doc" | cut -d' ' -f1)
# GTK 4 dialogs (zenity on newer distributions) look for a desktop portal over
# D-Bus; a bare test machine has neither, so use a session bus and no portal.
export DISPLAY=:99 NO_AT_BRIDGE=1 GDK_DEBUG=no-portals
Xvfb :99 -screen 0 1400x900x24 >/dev/null 2>&1 &
xvfb=$!
sleep 2
shot() { import -window root "$out/$1.png"; }
json=()
res() { json+=("\"$1\": $2"); }

dbus-run-session -- "$bin" "$doc" > "$out/app.log" 2>&1 &
pid=$!
sleep 20
if kill -0 $pid 2>/dev/null; then res running true; else res running false; fi
shot 01-start

xdotool mousemove 330 330 click 1; sleep 0.5
xdotool key ctrl+End Return Return; xdotool type --delay 40 "Testet paa Linux."
sleep 1.5; xdotool key ctrl+s; sleep 3
shot 02-gemt
after=$(sha1sum "$doc" | cut -d' ' -f1)
if [ "$before" != "$after" ] && grep -q "Testet paa Linux" "$doc"; then res saved true; else res saved false; fi

xdotool key ctrl+p
# zenity can take a while to start on a fresh machine; wait for its window.
if win=$(timeout 40 xdotool search --sync --name "Gem en kopi" | head -1); then res dialog true; else res dialog false; fi
sleep 1
shot 03-gem-dialog
[ -n "${win:-}" ] && xdotool windowactivate --sync "$win" 2>/dev/null; xdotool windowfocus "${win:-0}" 2>/dev/null
xdotool key ctrl+a; xdotool type --delay 30 "$work/faktura-linux.pdf"; xdotool key Return; sleep 5
shot 04-efter-pdf
pdf="$work/faktura-linux.pdf"
if [ -f "$pdf" ] && head -c 4 "$pdf" | grep -q "%PDF"; then res pdf true; cp "$pdf" "$out/"; else res pdf false; fi
cp "$doc" "$out/faktura-efter-gem.pmd"
kill $pid $xvfb 2>/dev/null || true
( IFS=,; echo "{ ${json[*]} }" ) | tee "$out/results.json"
grep -q '"saved": true' "$out/results.json" && grep -q '"pdf": true' "$out/results.json"
