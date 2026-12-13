# PMD Studio

En editor til [Portable Markdown](https://github.com/portable-markdown) (`.pmd`): du skriver Markdown og ser faste, trykklare sider ved siden af. Siderne sættes op af referenceimplementeringen [pmd-rs](https://github.com/portable-markdown/pmd-rs), som kører indbygget som WebAssembly. Alt sker lokalt, uden server og uden net.

Samme editor findes i fire udgaver:

| Udgave | Mappe | Hvad |
|:--|:--|:--|
| Webapp | `pmd-studio/` | Én selvstændig HTML-fil, der kører i enhver moderne browser |
| Portable programmer | `pmd-desktop/` | Windows, Mac og Linux uden installation, bygget med Neutralinojs |
| Dokument-app | `pmd-apple/` | SwiftUI til iPhone (også iPhone Duo), iPad og Mac, med Filer, iCloud og autosave |
| Værktøjer | `pmd-tools/` | Kommandolinje: Markdown→PMD, dansk orddeling, tjek, PDF og opsamling af formularsvar |

Det kan den blandt andet: skabeloner, menuer til udseende, sidetal, selvopdaterende indholdsfortegnelse, formularer, dansk orddeling, billedbeskrivelser og tjek af tilgængelighed, PDF efter PDF/UA og Word (.docx).

## Byg

Kræver Node 22 og `zip`.

```sh
bash scripts/build-all.sh
```

Det giver `out/PMD Studio.html`, `out/PMD-Studio-Windows.zip`, `-Mac.zip` og `-Linux.zip`, og det lægger webappen ind i Apple-projektet. Derefter kan Apple-appen bygges:

```sh
brew install xcodegen
cd pmd-apple && xcodegen && open PMDStudio.xcodeproj
```

## Test

Hvert push kører [workflowet](.github/workflows/test.yml):

- **Linux:** bygger alt og kører CommonMark-specifikationens 652 eksempler gennem Markdown→PMD, orddeling, Word og PDF.
- **Windows, Mac og Linux:** starter det færdige program med en faktura, skriver, gemmer med Ctrl/⌘S og laver en PDF med Ctrl/⌘P gennem systemets gem-dialog. Skærmbilleder og resultater gemmes.
- **Xcode:** bygger Mac-appen og kører en UI-test på iPhone Duo, en almindelig iPhone og iPad: nyt dokument, skabelonen Brev, siderne, liggende format og Del-menuen.
- **PDF/UA:** alle PDF'er fra testene tjekkes med [veraPDF](https://verapdf.org).

## Licens

MIT, se [LICENSE](LICENSE). Indbyggede dele fra andre står i [THIRD-PARTY.md](THIRD-PARTY.md).
