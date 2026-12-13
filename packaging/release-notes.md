PMD Studio @VERSION@: en editor til Portable Markdown (`.pmd`), hvor du skriver Markdown og ser faste, trykklare sider ved siden af. Alt kører lokalt.

## Hent

| System | Fil |
|:--|:--|
| Windows 10 og 11 | `PMD-Studio-Windows.zip`: portabel, pak ud og kør `PMD Studio.exe` |
| Mac (Apple Silicon og Intel) | `PMD-Studio-Mac.zip`: portabel `PMD Studio.app` |
| Debian, Ubuntu, Mint | `pmd-studio_@VERSION@_amd64.deb` (eller `_arm64`): `sudo apt install ./pmd-studio_*.deb` |
| Fedora | `pmd-studio-@VERSION@-1.x86_64.rpm` (eller `.aarch64`): `sudo dnf install ./pmd-studio-*.rpm` |
| openSUSE | samme `.rpm`: `sudo zypper install --allow-unsigned-rpm ./pmd-studio-*.rpm` |
| Anden Linux | `PMD-Studio-Linux.zip`: portabel, kræver WebKitGTK 4.1 og zenity eller kdialog |
| Browser | `PMD-Studio.html`: åbn filen |

## Godt at vide

- Programmerne er **ikke signeret**. Windows viser "Windows beskyttede din pc": vælg *Flere oplysninger* → *Kør alligevel*. På Mac: højreklik på appen → *Åbn* første gang.
- Det er en tidlig udgave. Dokument-appen til iPhone, iPad og Mac ligger som Xcode-projekt i mappen `pmd-apple` og er ikke med her.
- Alle filer er bygget og testet automatisk på Windows, Mac og Linux, før udgivelsen blev lavet: åbn, gem, PDF gennem systemets gem-dialog og PDF/UA-tjek med veraPDF.
