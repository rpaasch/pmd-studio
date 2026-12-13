#!/usr/bin/env bash
# Makes .deb and .rpm packages of the portable Linux program, for x64 and arm64.
# Needs dpkg-deb and rpmbuild (Debian/Ubuntu: apt install rpm).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
version="${VERSION:-$(cat "$root/VERSION")}"; date="$(date -u +%Y-%m-%d)"
dist="$root/pmd-desktop/dist/pmd-studio"; out="$root/out"; pk="$root/packaging/linux"
summary="Editor til Portable Markdown (.pmd) med PDF- og Word-eksport"

stage() { # $1 = neutralino binary, $2 = staging root
  local r="$2"
  install -Dm755 "$1" "$r/usr/bin/pmd-studio"
  install -Dm644 "$pk/pmd-studio.desktop" "$r/usr/share/applications/pmd-studio.desktop"
  install -Dm644 "$pk/pmd-studio-mime.xml" "$r/usr/share/mime/packages/pmd-studio.xml"
  sed "s/@VERSION@/$version/; s/@DATE@/$date/" "$pk/dk.rpaasch.pmdstudio.metainfo.xml" \
    | install -Dm644 /dev/stdin "$r/usr/share/metainfo/dk.rpaasch.pmdstudio.metainfo.xml"
  for s in 16 32 48 64 128 256 512; do
    install -Dm644 "$pk/icons/$s.png" "$r/usr/share/icons/hicolor/${s}x${s}/apps/pmd-studio.png"
  done
  install -Dm644 "$root/LICENSE" "$r/usr/share/doc/pmd-studio/copyright"
  install -Dm644 "$root/THIRD-PARTY.md" "$r/usr/share/doc/pmd-studio/THIRD-PARTY.md"
}

for arch in x64 arm64; do
  bin="$dist/pmd-studio-linux_$arch"; [ -f "$bin" ] || { echo "mangler $bin"; continue; }
  case $arch in x64) deb=amd64; rpm=x86_64;; arm64) deb=arm64; rpm=aarch64;; esac

  # .deb
  d="$(mktemp -d)"; chmod 755 "$d"; stage "$bin" "$d"
  mkdir -p "$d/DEBIAN"
  cat > "$d/DEBIAN/control" <<CTRL
Package: pmd-studio
Version: $version
Architecture: $deb
Maintainer: Rasmus Paasch (@rpaasch) <rpaasch@users.noreply.github.com>
Depends: libwebkit2gtk-4.1-0, libgtk-3-0 | libgtk-3-0t64, zenity | kdialog
Section: editors
Priority: optional
Homepage: https://github.com/rpaasch/pmd-studio
Installed-Size: $(du -sk "$d/usr" | cut -f1)
Description: $summary
 Skriv Markdown og se faste, trykklare sider ved siden af. Skabeloner,
 menuer til udseende, sidetal, indholdsfortegnelse, formularer, dansk
 orddeling og tilgængelig PDF (PDF/UA) og Word. Alt kører lokalt.
CTRL
  dpkg-deb --root-owner-group -Zxz --build "$d" "$out/pmd-studio_${version}_${deb}.deb" >/dev/null
  rm -rf "$d"

  # .rpm. The WebKit library is loaded at run time, so it is named here by its
  # soname, which works on Fedora, openSUSE and the rest alike.
  top="$(mktemp -d)"; mkdir -p "$top"/{BUILD,RPMS,SOURCES,SPECS,SRPMS,BUILDROOT}
  b="$top/stage"; stage "$bin" "$b"
  lib64="()(64bit)"  # both x86_64 and aarch64 are 64-bit
  cat > "$top/SPECS/pmd-studio.spec" <<SPEC
%global debug_package %{nil}
%global __os_install_post %{nil}
%global __strip /bin/true
%global _build_id_links none
Name: pmd-studio
Version: $version
Release: 1
Summary: $summary
License: MIT
URL: https://github.com/rpaasch/pmd-studio
Packager: Rasmus Paasch (@rpaasch) <rpaasch@users.noreply.github.com>
Requires: libwebkit2gtk-4.1.so.0$lib64
Requires: (zenity or kdialog)
AutoReqProv: no

%description
Skriv Markdown og se faste, trykklare sider ved siden af. Skabeloner, menuer
til udseende, sidetal, indholdsfortegnelse, formularer, dansk orddeling og
tilgængelig PDF (PDF/UA) og Word. Alt kører lokalt.

%install
cp -a $b/. %{buildroot}/

%files
/usr/bin/pmd-studio
/usr/share/applications/pmd-studio.desktop
/usr/share/mime/packages/pmd-studio.xml
/usr/share/metainfo/dk.rpaasch.pmdstudio.metainfo.xml
/usr/share/icons/hicolor/*/apps/pmd-studio.png
%doc /usr/share/doc/pmd-studio
SPEC
  rpmbuild -bb --quiet --target "$rpm" --define "_topdir $top" "$top/SPECS/pmd-studio.spec" >/dev/null
  cp "$top"/RPMS/*/*.rpm "$out/"
  rm -rf "$top"
done
ls -la "$out"/*.deb "$out"/*.rpm
