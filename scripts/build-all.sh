#!/usr/bin/env bash
# Builds everything from source:
#   pmd-studio/dist/pmd-studio.html        the web app (one self-contained file)
#   pmd-apple/PMDStudio/Resources/          the same file for the iPhone/iPad/Mac app
#   pmd-desktop/dist/pmd-studio/            the portable Windows, Mac and Linux programs
#   out/*.zip                               the packages that are handed out
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

for d in pmd-tools pmd-studio pmd-desktop; do (cd "$d" && npm ci --no-audit --no-fund); done
(cd pmd-tools && npm run build && npm test)
(cd pmd-studio && node build.js)
mkdir -p pmd-apple/PMDStudio/Resources
cp pmd-studio/dist/pmd-studio.html pmd-apple/PMDStudio/Resources/pmd-studio.html

version="${VERSION:-$(cat VERSION)}"; export VERSION="$version"
cd pmd-desktop
node -e 'const f="neutralino.config.json",c=JSON.parse(require("fs").readFileSync(f));c.version=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(c,null,2)+"\n")' "$version"
[ -d bin ] || npx neu update
node build.js
npx neu build --release --embed-resources
cd "$root"
node scripts/icons.mjs
bash scripts/package.sh
if command -v rpmbuild >/dev/null && command -v dpkg-deb >/dev/null; then
  bash scripts/linux-packages.sh
else
  echo "Springer .deb og .rpm over: kræver dpkg-deb og rpmbuild"
fi
