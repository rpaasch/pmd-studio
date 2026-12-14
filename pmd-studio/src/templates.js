// Templates for "Ny". Each is a body in PMD syntax, metadata, a little CSS of
// its own and settings for the Tilpas panel.

const { DEFAULTS } = require("./appearance");
const pictures = require("./template-assets");

const MONTHS = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
function today() {
  const d = new Date();
  return { long: `${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`, iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, d };
}
function plusDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function templates() {
  const t = today();
  return [
    {
      id: "blank",
      name: "Tomt dokument",
      desc: "En overskrift og plads til at skrive.",
      file: "Uden titel.pmd",
      meta: [["title", "Uden titel"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS },
      body: `# Uden titel\n\nSkriv din tekst her.`,
    },
    {
      id: "letter",
      name: "Brev",
      desc: "Afsender, modtager, dato, emne og hilsen.",
      file: "Brev.pmd",
      meta: [["title", "Brev"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS, pageNumbers: "bottom-right", pageFormat: "side-n-af-m", firstPage: false, align: "start" },
      css: `afsender { text-align: end; font-size: 0.92em; color: #555555; margin-bottom: 1.5em; }\ndato { text-align: end; margin-top: 2em; margin-bottom: 2em; }\nhilsen { margin-top: 2.2em; }`,
      body: `::: afsender
**Dit navn**\\
Din adresse\\
Postnummer og by\\
Telefon og e-mail
:::

Modtagerens navn\\
Adresse\\
Postnummer og by

::: dato
${t.long.replace(". ", "\\. ")}
:::

**Emne: Skriv emnet her**

Kære modtager

Skriv brevets indhold her. Første afsnit siger, hvorfor du skriver.

Andet afsnit uddyber og siger, hvad du gerne vil have, modtageren gør.

::: hilsen
Med venlig hilsen

Dit navn
:::`,
    },
    {
      id: "letterhead",
      name: "Brev med logo",
      desc: "Brevhoved med logo og afsender, sidefod på hver side.",
      file: "Brev.pmd",
      meta: [["title", "Brev"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS, bodyFont: "sans", fontSize: 10.5, accent: "#2e6e5a", align: "start", pageNumbers: "bottom-right", pageFormat: "side-n-af-m", firstPage: true, footerText: "Firmanavn · Adresse · Telefon · www.example.dk" },
      css: `brevhoved { margin-bottom: 2.5em; }\nbrevhoved th, brevhoved td { border: none; font-weight: 400; padding: 0; }\nbrevhoved th { font-size: 1pt; }\nbrevhoved img { width: 48mm; }\nbrevhoved table { width: 100%; font-size: 0.9em; color: #555555; }\ndato { text-align: end; margin-top: 1.5em; margin-bottom: 2em; }\nhilsen { margin-top: 2.2em; }`,
      assets: [pictures.logo()],
      body: `:::: brevhoved
::: table
| | |
|:--|--:|
| ![Logo](asset:logo) | **Firmanavn** |
| ^ | Adresse |
| ^ | Postnummer og by |
| ^ | Telefon og e-mail |
:::
::::

Modtagerens navn\\
Adresse\\
Postnummer og by

::: dato
${t.long.replace(". ", "\\. ")}
:::

**Emne: Skriv emnet her**

Kære modtager

Skriv brevets indhold her. Tryk på logoet på siden for at skifte det ud med jeres eget.

Sidefoden med firmanavn, adresse og sidetal står nederst på hver side. Den rettes under *Tilpas › Sidefod*.

::: hilsen
Med venlig hilsen

Dit navn\\
Titel
:::`,
    },
    {
      id: "newsletter",
      name: "Nyhedsbrev",
      desc: "Logo og titel øverst, nyheder i afsnit, sidehoved og sidefod.",
      file: "Nyhedsbrev.pmd",
      meta: [["title", "Nyhedsbrev"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS, bodyFont: "serif", headingFont: "sans", accent: "#2e6e5a", pageNumbers: "bottom-center", pageFormat: "side-n-af-m", header: "title-date", firstPage: false, footerText: "Afsender · www.example.dk" },
      css: `masthead { margin-bottom: 1.5em; }\nmasthead th, masthead td { border: none; padding: 0; font-weight: 400; }\nmasthead img { width: 36mm; }\nmasthead table { width: 100%; }\nindledning { font-size: 1.12em; color: #444444; margin-bottom: 1.5em; }`,
      assets: [pictures.logo()],
      body: `::: masthead
| ![Logo](asset:logo) | **Nyhedsbrev** ${MONTHS[t.d.getMonth()]} ${t.d.getFullYear()} |
|:--|--:|
:::

# Overskrift på månedens nyhedsbrev

::: indledning
En kort indledning, der fortæller, hvad brevet handler om.
:::

## Første nyhed

Skriv nyheden her. Tryk på teksten på siden for at rette den, og på logoet for at skifte det.

## Anden nyhed

Endnu en nyhed. Under *Tilpas* vælger du skrift, farve, sidehoved og sidefod.

## Kalender

| Dato | Hvad |
|:--|:--|
| 1. januar | Noget der sker |
| 15. januar | Noget andet |`,
    },
    {
      id: "minutes",
      name: "Mødereferat",
      desc: "Mødefakta, dagsorden, beslutninger og opgaver med afkrydsning.",
      file: "Referat.pmd",
      meta: [["title", "Referat"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS, bodyFont: "sans", fontSize: 10.5, accent: "#2e6e5a", header: "title-date", pageFormat: "side-n-af-m" },
      css: `fakta { background-color: #f1f5f3; padding: 8pt 12pt; margin-bottom: 1.2em; }\nfakta p { margin-top: 0.15em; margin-bottom: 0.15em; }`,
      body: `# Referat: Navn på mødet

::: fakta
**Dato:** ${t.long}, kl. 14.00–15.30

**Sted:** Mødelokale

**Deltagere:** Navn, Navn, Navn

**Afbud:** Navn

**Referent:** Navn
:::

## 1. Godkendelse af dagsorden

Dagsordenen blev godkendt.

## 2. Første punkt

Kort om drøftelsen.

**Beslutning:** Hvad der blev besluttet.

## 3. Andet punkt

Kort om drøftelsen.

**Beslutning:** Hvad der blev besluttet.

## 4. Eventuelt

Intet.

## Opgaver

| Opgave | Ansvarlig | Frist |
|:--|:--|:--|
| Beskriv opgaven | Navn | ${plusDays(14)} |
| Beskriv opgaven | Navn | ${plusDays(30)} |

:check{name=udsendt} Referatet er sendt til deltagerne`,
    },
    {
      id: "report",
      name: "Rapport",
      desc: "Forside, indholdsfortegnelse med sidetal, afsnit og sidehoved.",
      file: "Rapport.pmd",
      meta: [["title", "Rapportens titel"], ["lang", "da"], ["date", t.iso], ["author", "Dit navn"]],
      settings: { ...DEFAULTS, align: "justify", accent: "#1f4e79", header: "title", pageFormat: "side-n-af-m", firstPage: false, paragraphs: "space" },
      css: `forside { margin-top: 55mm; break-after: page; }\nforside h1 { font-size: 30pt; margin-bottom: 0.3em; }\nundertitel { font-size: 14pt; color: #555555; margin-bottom: 4em; }\nindhold { page-label: lower-roman; }\n#indledning { page-label: decimal 1; }\nh2 { break-before: auto; }`,
      body: `::: forside
# Rapportens titel

::: undertitel
En undertitel, der siger, hvad rapporten handler om
:::

**Dit navn**\\
${t.long.replace(". ", "\\. ")}
:::

::: indhold
## Indhold {#indhold}

::: indholdsfortegnelse
:::
:::

:: page-break

## 1. Indledning {#indledning}

Skriv, hvad rapporten handler om, og hvorfor den er skrevet. Indholdsfortegnelsen opdaterer sig selv: tilføj en overskrift, så kommer den med, og sidetallene passer altid.

### Formål

Et underafsnit på niveau 3 står indrykket i indholdsfortegnelsen.

## 2. Baggrund {#baggrund}

Beskriv baggrunden.

## 3. Resultater {#resultater}

Beskriv resultaterne. En tabel:

| Måling | Før | Efter |
|:--|--:|--:|
| Første | 12 | 18 |
| Anden | 7 | 9 |

::: note
En boks til noget, læseren ikke må overse.
:::

## 4. Konklusion {#konklusion}

Opsummér, og sig, hvad der skal ske nu.`,
    },
    {
      id: "form",
      name: "Tilmelding",
      desc: "Formular med tekstfelter, afkrydsning og valg, der kan udfyldes og samles op.",
      file: "Tilmelding.pmd",
      meta: [["title", "Tilmelding"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS, bodyFont: "sans", accent: "#7a3e9d", pageNumbers: "none", tables: "plain" },
      css: `.bred { width: 100%; }\nfield { width: 70%; }\ntd p { margin-top: 0.2em; margin-bottom: 0.2em; }`,
      body: `# Tilmelding: Arrangementets navn

Udfyld formularen, og send filen tilbage senest ${plusDays(14)}. Svarene gemmes i filen.

## Om dig

| Spørgsmål | Svar |
|:--|:--|
| Navn | :field{name=navn} |
| E-mail | :field{name=email} |
| Telefon | :field{name=telefon} |

## Hvilke dage deltager du?

:check{name=dag-1} Dag 1

:check{name=dag-2} Dag 2

## Mad

:choice{name=mad value=almindelig} Almindelig :choice{name=mad value=vegetar} Vegetar :choice{name=mad value=ingen} Ingen mad

## Bemærkninger

:field{name=bemaerkninger .bred}`,
    },
    {
      id: "invoice",
      name: "Faktura",
      desc: "Tabel med formler: linjer, subtotal, moms og total regnes og tjekkes.",
      file: "Faktura.pmd",
      meta: [["title", "Faktura 2026-001"], ["lang", "da"], ["date", t.iso]],
      settings: { ...DEFAULTS, bodyFont: "sans", fontSize: 10, accent: "#1d1d1f", pageNumbers: "none", tables: "lines", numbers: "da" },
      css: `afsender { text-align: end; margin-bottom: 2em; }\ntotal { font-weight: 700; }\ntable { width: 100%; font-feature-settings: "tnum"; }`,
      body: `::: afsender
**Firmanavn**\\
Adresse, postnummer og by\\
CVR 12345678
:::

# Faktura 2026-001

Kundens navn\\
Adresse\\
Postnummer og by

Fakturadato: ${t.long}\\
Betales senest: ${plusDays(30)}

::: table {#linjer}
:: column {name=tekst}
:: column {name=antal type=number}
:: column {name=pris type=number decimals=2 unit=DKK}
:: column {name=beloeb type=number decimals=2 unit=DKK is="antal * pris"}

| Beskrivelse | Antal | Pris | Beløb |
|:--|--:|--:|--:|
| Ydelse | 10 | 450.00 | 4500.00 |
| Materialer | 1 | 1250.00 | 1250.00 |
| Subtotal | | | 5750.00 | {name=subtotal is="sum(above)"}
| Moms 25 % | | | 1437.50 | {name=moms is="round(subtotal * 0.25, 2)"}
| I alt, DKK | | | 7187.50 | {is="subtotal + moms"}
:::

Ret antal og pris, og vælg *Indsæt › Genberegn formler*, så passer beløbene igen.

Betaling til reg.nr. 0000, konto 0000000000. Angiv fakturanummer ved betaling.`,
    },
  ];
}

module.exports = { templates, today };
