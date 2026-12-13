# PMD Studio til iPhone, iPad og Mac

En dokument-app i SwiftUI. Editoren er den samme webapp som i browseren
(`PMDStudio/Resources/pmd-studio.html`), vist i en WKWebView. Systemet ejer
filen: Filer, iCloud Drive, Finder, autosave, versioner og seneste dokumenter
virker som i enhver dokument-app. `.pmd` er registreret som filtype, og `.md`
kan åbnes og konverteres.

## Byg

```sh
brew install xcodegen
cd pmd-apple
xcodegen            # laver PMDStudio.xcodeproj
open PMDStudio.xcodeproj
```

Vælg dit team under Signing & Capabilities, og byg til iPhone, iPad eller
"My Mac". Kræver Xcode 15 eller nyere, iOS 17 og macOS 14.

## Sådan hænger det sammen

| Fil | Hvad |
|:--|:--|
| `PMDStudioApp.swift` | `DocumentGroup` med en ny tom fil (editoren viser så skabelonerne) |
| `PMDDocument.swift` | `FileDocument`: filen er dens UTF-8-tekst. Filtyperne `dk.paasch.pmd` og Markdown |
| `EditorWebView.swift` | WKWebView for iOS og macOS og broen `window.PMDHost` til webappen |
| `project.yml` | XcodeGen-projekt: filtyper, sandbox, ikon |

Broen: webappen siger `ready`, appen sender filen med `pmdHostLoad(text, navn)`,
hver ændring kommer tilbage som `change` og opdaterer dokumentet (systemet
gemmer). PDF, Word og CSV kommer som `export` og åbner delingsarket på iOS og
en gem-dialog på Mac. Links åbnes uden for appen.

Opdatér webappen ved at kopiere en ny `pmd-studio.html` ind i `Resources`.
