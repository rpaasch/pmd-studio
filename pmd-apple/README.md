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
xcodegen && open PMDStudio.xcodeproj
```

`xcodegen` bygger selv webappen ind i projektet (med Node, ellers hentes den fra den seneste udgivelse) og sætter versionen fra `VERSION` og et build-nummer, der altid stiger. Dit team-ID læses fra udviklercertifikatet i nøgleringen og skrives kun i den lokale `Version.xcconfig`, som git ignorerer. Det kommer aldrig i repository'et. Vælg din iPhone, iPad eller "My Mac", og tryk ▶︎. Kræver Xcode 26 eller nyere. Til iOS 27 (fx iPhone Duo) skal det være Xcode 27.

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

**Én gang:**

1. Opret appen i [App Store Connect](https://appstoreconnect.apple.com): *Apps* → **+** → *Ny app*. iOS, navnet "PMD Studio", bundle-id `dk.paasch.pmdstudio`, SKU fx `pmdstudio`.
2. Lav en API-nøgle: *Users and Access* → *Integrations* → *App Store Connect API* → **+**, adgang **Admin** (så GitHub kan lave signeringscertifikatet selv). Hent `.p8`-filen.
3. Læg fire hemmeligheder i repository'et under *Settings* → *Secrets and variables* → *Actions*:

   | Navn | Indhold |
   |:--|:--|
   | `APP_STORE_CONNECT_KEY_ID` | Nøglens ID |
   | `APP_STORE_CONNECT_ISSUER_ID` | Issuer ID (øverst på API-siden) |
   | `APP_STORE_CONNECT_KEY` | Hele indholdet af `.p8`-filen |
   | `APPLE_TEAM_ID` | Dit team-ID. Hemmeligheder er ikke synlige for andre, heller ikke i et offentligt repository |

**Hver gang:** *Actions* → **Byg og test** → **Run workflow** med flueben ved *Send til TestFlight*. Efter 5–30 minutter ligger buildet i TestFlight-appen.

Fra Xcode kan du også gøre det selv: *Any iOS Device* → *Product* → **Archive** → **Distribute App** → *TestFlight & App Store*. Build-nummeret er antallet af commits, så det stiger af sig selv.
