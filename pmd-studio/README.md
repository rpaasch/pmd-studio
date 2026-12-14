# PMD Studio

En editor til Portable Markdown (.pmd) i browseren. Hele programmet er én HTML-fil (`dist/pmd-studio.html`). Den kører uden server og uden net. Referenceimplementeringen pmd-rs er indbygget som WebAssembly og sætter siderne op.

- **Selvopdaterende indholdsfortegnelse:** `::: indholdsfortegnelse` + `:::` i teksten bliver til en tabel med links og sidetal for overskrifter på niveau 2 og 3 (`{niveauer=2}` for kun niveau 2), hver gang filen vises eller gemmes. Når filen åbnes igen, står kun den tomme blok i editoren.
- **Skabeloner** under Ny: brev, mødereferat, rapport med indholdsfortegnelse, tilmelding og faktura med formler.
- **Tilpas**: vælg visning (Markdown, begge eller kun siderne) og udseende med valg, der viser, hvad de gør, og en levende miniature af første side: papir, margener, skrift (Noto Serif/Sans), størrelse, linjeafstand, justering, farve, sidetal, sidehoved og sidefod, tabeller og dansk talformat. Valgene skrives som almindelig CSS i stilen.
- **Ret direkte på siderne.** Klik på et afsnit, en overskrift eller et listepunkt, og ret det som almindelig tekst med fed, kursiv og links. Enter giver et nyt afsnit. Tryk på en tabelcelle for at rette den og lave nye rækker og kolonner, og på et billede for at skifte det. Felter åbnes som Markdown.
- **Hjælp der, hvor du står.** Under teksten viser en linje, hvad markøren står i (tabel, overskrift, blok, felt …), med de knapper der passer og en kort forklaring bag ?.
- **Menuer på siderne.** Højreklik, eller tryk med to fingre på en side: lav om til overskrift, liste eller citat, flyt op og ned, dupliker, slet, juster en kolonne til venstre, midt eller højre, og indsæt afsnit, billeder, tabeller og blokke.
- **Blokke med indhold** under *Indsæt › Blok med indhold*: brevhoved med logo, modtager, dato, hilsen, bånd ud til papirets kant, faktaboks, citat, kontakt, tabeller, tidsplan, tjekliste, trin, billede med tekst, tilmelding og samtykke.
- **Live med andre.** *Del › Del live* giver to links: ét der kan rette og ét der kun kan læse. Alle får et skørt navn (SkørUgle, RaketMus …), som de selv kan rette. Man ser på siderne og i teksten, hvor de andre skriver, og et afsnit er låst, så længe en anden skriver i det. Alt krypteres på enheden, før det sendes; serveren (en Cloudflare Worker i `live/`) kan ikke læse det og sletter det 30 dage efter sidste ændring. Uden net virker appen som før; ændringer flettes ind, når forbindelsen er tilbage.
- **Skabeloner med logo**: brev med brevhoved og nyhedsbrev, med sidefod og sidetal på hver side.
- **Tekst, Info, Filer, Formular, Kilde og CSS.** Body, CSS og metadata redigeres hver for sig. Base64-fonte og billeder ligger under *Filer*, så de ikke fylder i teksten.
- **Live sidevisning** med markerbar tekst, links og formularfelter, der kan udfyldes direkte.
- **Åbn og gem lokalt.** I Chrome og Edge skrives der direkte tilbage i filen (⌘S). I Safari og Firefox hentes filen i stedet. En kladde gemmes automatisk i browseren.
- **Markdown ind.** Åbn en .md-fil, så konverteres den. Billeder, der ligger ved siden af den, kan vælges bagefter.
- **Dansk orddeling, PDF-eksport, Word-eksport (.docx) og opsamling af formularsvar til CSV.** Word-filen får overskrifter som rigtige Word-typografier, tabeller, billeder (SVG med PNG-reserve), afkrydsningsfelter, sidehoved/sidefod med sidetal og indlejrede fonte. Links og sidehenvisninger bliver Word-bogmærker og -felter, som Word opdaterer ved åbning.
- Mangler dokumentet en font, tilføjes den automatisk. Skriftens lille, latinske udgave bruges som standard. Skriver du græsk eller kyrillisk, skiftes der til en større udgave, og pile, matematiske tegn og andre symboler kommer fra et udsnit af DejaVu Sans. Fjerner du tegnene igen, skrumper filen tilbage.

## Til forskellige brugere

- **Nye brugere:** Knappen **?** forklarer det vigtigste. Fejl vises på dansk med en forklaring, og mange kan rettes med én knap, fx `* punkt` → `- punkt`, `_kursiv_` → `*kursiv*` og forkerte beløb i en faktura. Vaner fra anden Markdown, der ikke virker i PMD, giver et tip.
- **Dem, der udfylder en formular:** Åbn filen, udfyld felterne på siden, og tryk Gem. En bjælke over siderne fortæller, hvad man skal gøre.
- **Skærmlæsere og tastatur:** Faner, paneler, sider og formularfelter har beskrivende navne, og formularfelter bruger teksten ved siden af som navn.
- **Sikkerhed:** Links åbnes kun, hvis de er https, mailto eller tel. `javascript:`-links bliver fjernet ved konvertering, kan ikke klikkes og kommer ikke med i Word. Billeder vises som data-URI'er uden scripts.
- **Lange dokumenter:** Sidevisningen venter længere med at opdatere, jo længere det tager at sætte siderne op.

## Tilgængelighed

- **Billedbeskrivelser:** Når du indsætter et billede, kommer en dialog med billedet, gode råd og et valg om at markere det som pynt, så skærmlæsere springer det over. Beskrivelser, der ligner filnavne, starter med "Billede af" eller er for lange, giver et tip med en Beskriv-knap.
- **Fanen Tjek:** Den viser titel, sprog, overskriftsstruktur (spring i niveauer og fed tekst, der ligner overskrifter), billeder, linktekster som "her", håndlavede lister, tabeller uden overskrifter, STORE BOGSTAVER, ledetekster til formularfelter og kontrasten i accentfarven. Den viser også **læserækkefølgen**, sådan som en skærmlæser møder dokumentet.
- **PDF'er** fra PMD Studio består PDF/UA-1 i veraPDF.

## Byg

```sh
npm install
node build.js    # kræver ../pmd-tools (konverter, orddeling, fonte og pmd.wasm)
```

## Licens

MIT. Indeholder pmd-rs (MIT), CodeMirror (MIT), micromark/mdast (MIT), Noto-fonte (OFL 1.1) og danske orddelingsmønstre (LGPL).
