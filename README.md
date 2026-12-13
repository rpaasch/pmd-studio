# PMD Studio

En editor til [Portable Markdown](https://github.com/portable-markdown) (`.pmd`): du skriver Markdown og ser faste, trykklare sider ved siden af. Siderne sættes op af referenceimplementeringen [pmd-rs](https://github.com/portable-markdown/pmd-rs), som kører indbygget som WebAssembly. Alt sker lokalt, uden server og uden net.

Samme editor findes i fire udgaver:

| Udgave | Mappe | Hvad |
|:--|:--|:--|
| Webapp | `pmd-studio/` | Én selvstændig HTML-fil, der kører i enhver moderne browser |
| Desktop-programmer | `pmd-desktop/` | Windows, Mac og Linux, bygget med Neutralinojs |
| Dokument-app | `pmd-apple/` | SwiftUI til iPhone (også iPhone Duo), iPad og Mac, med Filer, iCloud og autosave |
| Værktøjer | `pmd-tools/` | Kommandolinje: Markdown→PMD, dansk orddeling, tjek, PDF og opsamling af formularsvar |

Det kan den blandt andet: skabeloner, menuer til udseende, sidetal, selvopdaterende indholdsfortegnelse, formularer, dansk orddeling, billedbeskrivelser og tjek af tilgængelighed, PDF efter PDF/UA og Word (.docx).

## Installér

Hent den nyeste version under [**Releases**](https://github.com/rpaasch/pmd-studio/releases/latest).

| System | Fil | Sådan |
|:--|:--|:--|
| Windows | `PMD-Studio-Windows.zip` | **Portabel:** pak ud og kør `PMD Studio.exe`, også fra et USB-stik. Intet installeres, og der skrives intet ved siden af programmet. Microsofts WebView2 (følger med Windows 10 og 11) har sin cache i `%APPDATA%\PMD Studio.exe`. |
| Mac | `PMD-Studio-Mac.zip` | Portabel `PMD Studio.app` til Apple Silicon og Intel. Ikke signeret: højreklik → Åbn første gang. |
| Debian, Ubuntu, Mint | `pmd-studio_<version>_amd64.deb` (eller `_arm64`) | `sudo apt install ./pmd-studio_*.deb` |
| Fedora | `pmd-studio-<version>-1.x86_64.rpm` (eller `.aarch64`) | `sudo dnf install ./pmd-studio-*.rpm` |
| openSUSE | samme `.rpm` | `sudo zypper install --allow-unsigned-rpm ./pmd-studio-*.rpm` |
| Anden Linux | `PMD-Studio-Linux.zip` | Portabel: pak ud og kør `./pmd-studio`. Kræver WebKitGTK 4.1 og zenity eller kdialog. |
| Browser | `PMD-Studio.html` | Åbn filen. Chrome og Edge kan gemme direkte i filen. |

Pakkerne til Linux lægger PMD Studio i programmenuen, registrerer `.pmd` som filtype, så filerne åbner med dobbeltklik, og trækker selv WebKitGTK og fil-dialogerne med.

## Byg

Kræver Node 22 og `zip`. Til .deb og .rpm også `dpkg-deb` og `rpmbuild` (på Debian og Ubuntu: `sudo apt install rpm`).

```sh
bash scripts/build-all.sh
```

Det giver i `out/`:

- `PMD Studio.html`
- `PMD-Studio-Windows.zip`, `PMD-Studio-Mac.zip` og `PMD-Studio-Linux.zip`
- `.deb` og `.rpm` til x64 og arm64

Webappen lægges også ind i Apple-projektet. Derefter kan Apple-appen bygges med Xcode 26 eller nyere:

```sh
brew install xcodegen
cd pmd-apple && xcodegen && open PMDStudio.xcodeproj
```

## Test

Workflowet [Byg og test](.github/workflows/test.yml) kører kun, når du starter det: *Actions* → **Byg og test** → **Run workflow**. Skærmbilleder og resultater gemmes under *Artifacts*:

- **Byg:** alt bygges fra bunden, og CommonMark-specifikationens 652 eksempler køres gennem Markdown→PMD, orddeling, Word og PDF.
- **Windows og Mac:** det portable program startes med en faktura. Testen skriver, gemmer med Ctrl/⌘S og laver en PDF med Ctrl/⌘P gennem systemets egen gem-dialog. På Windows tjekkes også, hvad programmet efterlader.
- **Linux:** .deb-pakken installeres på Ubuntu, og samme test køres på det installerede program. .rpm-pakken installeres på Fedora og openSUSE.
- **Xcode:** Mac-appen bygges og startes. En UI-test kører på iPhone Duo, en almindelig iPhone og iPad: nyt dokument, skabelonen Brev, siderne, liggende format og Del-menuen.
- **PDF/UA:** alle PDF'er fra testene tjekkes med [veraPDF](https://verapdf.org).

## Udgiv en ny version

1. Skriv det nye versionsnummer i filen `VERSION` (fx `0.2.0`), og skub.
2. *Actions* → **Byg og test** → **Run workflow**, og sæt flueben ved:
   - **Lav en udgivelse**: består alle test, laves mærket `v0.2.0` og en udgivelse med alle pakkerne. Versioner, der begynder med 0, markeres som pre-release.
   - **Send til TestFlight**: iPhone- og iPad-appen bygges, signeres og sendes til TestFlight. Nøglen til App Store Connect hentes fra Workeren i `worker/` over OIDC, så intet hemmeligt ligger i repository'et (se [pmd-apple/README.md](pmd-apple/README.md#testflight)).

Versionsnummeret kommer alle steder fra `VERSION`: webappen (under Hjælp og i statuslinjen), Windows-programmets egenskaber, Mac-appens Info.plist, .deb og .rpm, og Apple-appen.

## Licens

MIT, se [LICENSE](LICENSE). Indbyggede dele fra andre står i [THIRD-PARTY.md](THIRD-PARTY.md).
