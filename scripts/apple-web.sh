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

# Team ID for signing. Never stored in the repository: taken from PMD_TEAM_ID,
# or from the Apple Development/Distribution certificate in this Mac's
# keychain (its OU field), and written only to the ignored Version.xcconfig.
team="${PMD_TEAM_ID:-}"
if [ -z "$team" ] && command -v security >/dev/null; then
  for kind in "Apple Development" "Apple Distribution"; do
    team=$(security find-certificate -c "$kind" -p 2>/dev/null | openssl x509 -noout -subject -nameopt multiline 2>/dev/null \
      | sed -n 's/^ *organizationalUnitName *= *\([A-Z0-9]\{10\}\)$/\1/p' | head -1 || true)
    [ -n "$team" ] && break
  done
fi

{
  echo "// Made by scripts/apple-web.sh. Local only, not in git."
  echo "MARKETING_VERSION = $(tr -d '[:space:]' < "$root/VERSION")"
  echo "CURRENT_PROJECT_VERSION = $build"
  if [ -n "$team" ]; then echo "DEVELOPMENT_TEAM = $team"; fi
} > "$root/pmd-apple/Version.xcconfig"
[ -n "$team" ] || echo "Fandt intet udviklercertifikat: vælg dit team i Xcode under Signing & Capabilities." >&2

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
  # Releases before 1.0 are pre-releases, which /releases/latest leaves out.
  echo "Node mangler; henter webappen fra udgivelsen v$(tr -d '[:space:]' < "$root/VERSION") …"
  curl -fsSL -o "$dest" "https://github.com/rpaasch/pmd-studio/releases/download/v$(tr -d '[:space:]' < "$root/VERSION")/PMD-Studio.html"
fi
