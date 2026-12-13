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

## TestFlight

Kræver Apple Developer Program.

1. Opret appen i [App Store Connect](https://appstoreconnect.apple.com): *Apps* → **+** → *Ny app*. Vælg iOS (og macOS, hvis Mac-udgaven også skal med), navnet "PMD Studio", bundle-id `dk.paasch.pmdstudio` og et SKU, fx `pmdstudio`.
2. Lav projektet med dit team-ID (står under *Membership* på developer.apple.com):
   ```sh
   PMD_TEAM_ID=ABCDE12345 xcodegen && open PMDStudio.xcodeproj
   ```
3. Vælg **Any iOS Device (arm64)** som mål og *Product* → **Archive**.
4. I Organizer: **Distribute App** → **TestFlight & App Store** → *Distribute*.
5. Når buildet er behandlet (5–30 minutter), kan det installeres med TestFlight-appen af dig og op til 100 interne testere. Eksterne testere kræver en kort gennemgang fra Apple.

Hæv `CURRENT_PROJECT_VERSION` i `project.yml` før hver ny upload. Appen svarer selv nej til spørgsmålet om kryptering (`ITSAppUsesNonExemptEncryption`).
