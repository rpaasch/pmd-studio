#!/usr/bin/env bash
# Tests the portable Mac program: open a file, type, save with ⌘S, make a PDF
# with ⌘P through the real save panel. Keyboard and mouse need the
# Accessibility permission; if the machine does not give it, the script says so
# and keeps the screenshots it could take.
set -uo pipefail
app="$1"; fixture="$2"; out="$3"
mkdir -p "$out"
work="${RUNNER_TEMP:-/tmp}/pmdtest"; mkdir -p "$work"
doc="$work/faktura.pmd"; cp "$fixture" "$doc"
before=$(shasum "$doc" | cut -d' ' -f1)
shot() { screencapture -x "$out/$1.png" 2>/dev/null || echo "screencapture failed for $1"; }
json=()
res() { json+=("\"$1\": $2"); }

xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
"$app/Contents/MacOS/pmd-studio" "$doc" > "$out/app.log" 2>&1 &
pid=$!
sleep 25
if kill -0 $pid 2>/dev/null; then res running true; else res running false; fi
shot 01-start

# Bring it forward and make it fill the screen.
osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $pid) to true" 2>"$out/osa.err" && res accessibility true || res accessibility false
sleep 1
osascript -e "tell application \"System Events\" to tell (first process whose unix id is $pid) to set {position, size} of window 1 to {{0, 25}, {1280, 800}}" 2>>"$out/osa.err" || true
sleep 2
shot 02-forrest

# Click in the editor, type, ⌘S.
if command -v cliclick >/dev/null; then cliclick c:260,330; fi
sleep 0.5
osascript <<'OSA' 2>>"$out/osa.err"
tell application "System Events"
  key code 125 using command down
  keystroke return
  keystroke return
  keystroke "Testet paa Mac."
  delay 1.5
  keystroke "s" using command down
end tell
OSA
sleep 3
shot 03-gemt
after=$(shasum "$doc" | cut -d' ' -f1)
if [ "$before" != "$after" ] && grep -q "Testet paa Mac" "$doc"; then res saved true; else res saved false; fi

# ⌘P: macOS shows the save panel from a separate osascript process. It
# should hold just the file name; Return saves it in Documents.
rm -f "$HOME/Documents/faktura.pdf"
osascript -e 'tell application "System Events" to keystroke "p" using command down' 2>>"$out/osa.err"
for i in $(seq 1 30); do pgrep -x osascript >/dev/null && break; sleep 1; done
sleep 3
shot 04-gem-panel
osascript -e 'tell application "System Events" to tell process "osascript" to set frontmost to true' -e 'delay 0.5' -e 'tell application "System Events" to keystroke return' 2>>"$out/osa.err"
sleep 6
shot 05-efter-pdf
pdf="$HOME/Documents/faktura.pdf"
if [ -f "$pdf" ] && head -c 4 "$pdf" | grep -q "%PDF"; then res pdf true; cp "$pdf" "$out/faktura-mac.pdf"; else res pdf false; fi
# The panel held just the name if the file landed as Documents/faktura.pdf.
ls "$HOME/Documents" > "$out/documents.txt"
cp "$doc" "$out/faktura-efter-gem.pmd"

# The template chooser is a modal dialog with a blurred backdrop; photograph
# it too, to see whether this machine draws such dialogs.
if command -v cliclick >/dev/null; then cliclick c:35,80; sleep 4; shot 06-skabeloner; osascript -e 'tell application "System Events" to key code 53'; sleep 2; shot 07-efter-esc; fi

if kill -0 $pid 2>/dev/null; then res still_running true; else res still_running false; fi
kill $pid 2>/dev/null || true
( IFS=,; echo "{ ${json[*]} }" ) | tee "$out/results.json"
grep -q '"saved": true' "$out/results.json" && grep -q '"pdf": true' "$out/results.json"
