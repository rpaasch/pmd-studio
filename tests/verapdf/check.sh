#!/usr/bin/env bash
# Checks every PDF under the given folders against PDF/UA-1 with veraPDF.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
(cd "$here" && mvn -q dependency:build-classpath -Dmdep.outputFile=cp.txt)
cp="$(cat "$here/cp.txt")"
mapfile -t pdfs < <(find "$@" -name '*.pdf' | sort)
[ ${#pdfs[@]} -gt 0 ] || { echo "Ingen PDF'er fundet"; exit 1; }
java -cp "$cp" org.verapdf.apps.GreenfieldCliWrapper --flavour ua1 --format text "${pdfs[@]}" | tee verapdf.txt
! grep -q '^FAIL' verapdf.txt
