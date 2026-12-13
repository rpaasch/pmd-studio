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

`xcodegen` bygger selv webappen ind i projektet med Node, uden net (første gang skal `npm ci` køres i `pmd-tools` og `pmd-studio`), og sætter versionen fra `VERSION` og et build-nummer, der altid stiger. Dit team-ID læses fra udviklercertifikatet i nøgleringen og skrives kun i den lokale `Version.xcconfig`, som git ignorerer. Det kommer aldrig i repository'et. Vælg din iPhone, iPad eller "My Mac", og tryk ▶︎. Kræver Xcode 26 eller nyere. Til iOS 27 (fx iPhone Duo) skal det være Xcode 27.

## Sådan hænger det sammen

| Fil | Hvad |
|:--|:--|
| `PMDStudioApp.swift` | `DocumentGroup` med en ny tom fil (editoren viser så skabelonerne) |
| `PMDDocument.swift` | `FileDocument`: filen er dens UTF-8-tekst. Filtyperne `dk.rpaasch.pmd` og Markdown |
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

1. Opret appen i [App Store Connect](https://appstoreconnect.apple.com): *Apps* → **+** → *Ny app*. iOS, navnet "PMD Studio", bundle-id `dk.rpaasch.pmdstudio`, SKU fx `pmdstudio`.
2. Lav en API-nøgle: *Users and Access* → *Integrations* → *App Store Connect API* → **+**, adgang **Admin** (så GitHub kan lave signeringscertifikatet selv). Hent `.p8`-filen.
3. Læg nøglen i Workeren `pmd-studio-ci` (mappen `worker/`), samme mønster som ID3Maps-Workeren:
   ```sh
   cd worker
   npm install && npx wrangler deploy
   npx wrangler secret put ASC_KEY_ID        # nøglens ID
   npx wrangler secret put ASC_ISSUER_ID     # Issuer ID (øverst på API-siden)
   npx wrangler secret put APPLE_TEAM_ID     # dit team-ID
   npx wrangler secret put ASC_KEY < AuthKey_XXXXXXXXXX.p8
   ```

Intet af det ligger i repository'et eller i GitHubs indstillinger. GitHub får nøglen fra Workeren ved at vise et kortlivet OIDC-token, og Workeren udleverer den kun til en kørsel, der er startet manuelt på main i `rpaasch/pmd-studio`.

**Hver gang:** *Actions* → **Byg og test** → **Run workflow** med flueben ved *Send til TestFlight*. Efter 5–30 minutter ligger buildet i TestFlight-appen.

Fra Xcode kan du også gøre det selv: *Any iOS Device* → *Product* → **Archive** → **Distribute App** → *TestFlight & App Store*. Build-nummeret er antallet af commits, så det stiger af sig selv.
