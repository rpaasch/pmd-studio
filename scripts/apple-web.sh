#!/usr/bin/env bash
# Prepares the Apple project; XcodeGen runs this before it makes the project,
# so `xcodegen` is all it takes:
#   - Version.xcconfig: the version from VERSION and a build number that only
#     grows (PMD_BUILD_NUMBER, or the number of commits), as TestFlight wants
#   - the web app in pmd-apple/PMDStudio/Resources
#   - already there and newer than the web app's sources: nothing to do
#   - Node available: build it from source
#   - otherwise: take it from the latest release
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/pmd-apple/PMDStudio/Resources/pmd-studio.html"
mkdir -p "$(dirname "$dest")"

build="${PMD_BUILD_NUMBER:-$(git -C "$root" rev-list --count HEAD 2>/dev/null || echo 1)}"
printf '// Made by scripts/apple-web.sh from VERSION. Do not edit.\nMARKETING_VERSION = %s\nCURRENT_PROJECT_VERSION = %s\n' \
  "$(tr -d '[:space:]' < "$root/VERSION")" "$build" > "$root/pmd-apple/Version.xcconfig"

if [ -f "$dest" ] && [ -z "$(find "$root/pmd-studio/src" "$root/pmd-tools/src" -newer "$dest" -type f | head -1)" ]; then
  exit 0
fi
if command -v node >/dev/null && command -v npm >/dev/null; then
  echo "Bygger webappen til Apple-appen …"
  for d in pmd-tools pmd-studio; do
    [ -d "$root/$d/node_modules" ] || (cd "$root/$d" && npm ci --no-audit --no-fund --silent)
  done
  (cd "$root/pmd-studio" && node build.js >/dev/null)
  cp "$root/pmd-studio/dist/pmd-studio.html" "$dest"
else
  echo "Node mangler; henter webappen fra den seneste udgivelse …"
  curl -fsSL -o "$dest" https://github.com/rpaasch/pmd-studio/releases/latest/download/PMD-Studio.html
fi
