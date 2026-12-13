#!/usr/bin/env bash
# Packs the portable programs and the Xcode project into out/*.zip.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
version="${VERSION:-$(cat "$root/VERSION")}"
dist="$root/pmd-desktop/dist/pmd-studio"
out="$root/out"; stage="$out/stage"
rm -rf "${stage:?}"; mkdir -p "$stage/win" "$stage/mac/PMD Studio.app/Contents/MacOS" "$stage/mac/PMD Studio.app/Contents/Resources" "$stage/linux"

cp "$dist/pmd-studio-win_x64.exe" "$stage/win/PMD Studio.exe"
cp "$root/packaging/windows/LAES-MIG.txt" "$stage/win/LÆS MIG.txt"

app="$stage/mac/PMD Studio.app/Contents"
cp "$dist/pmd-studio-mac_universal" "$app/MacOS/pmd-studio"; chmod +x "$app/MacOS/pmd-studio"
sed "s/@VERSION@/$version/g" "$root/packaging/mac/Info.plist" > "$app/Info.plist"
cp "$out/icons/PMDStudio.icns" "$app/Resources/PMDStudio.icns"
cp "$root/packaging/mac/LAES-MIG.txt" "$stage/mac/LÆS MIG.txt"

cp "$dist/pmd-studio-linux_x64" "$stage/linux/pmd-studio"; chmod +x "$stage/linux/pmd-studio"
cp "$root/packaging/linux/pmd-studio.desktop" "$stage/linux/"
cp "$root/packaging/linux/LAES-MIG.txt" "$stage/linux/LÆS MIG.txt"
cp "$root/pmd-desktop/resources/icon.png" "$stage/linux/pmd-studio.png"

rm -f "$out"/PMD-Studio-*.zip
(cd "$stage/win" && zip -qX "$out/PMD-Studio-Windows.zip" ./*)
(cd "$stage/mac" && zip -qrX "$out/PMD-Studio-Mac.zip" "PMD Studio.app" "LÆS MIG.txt")
(cd "$stage/linux" && zip -qX "$out/PMD-Studio-Linux.zip" ./*)
cp "$root/pmd-studio/dist/pmd-studio.html" "$out/PMD Studio.html"
ls -la "$out"
