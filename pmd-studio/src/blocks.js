// Blocks with content ready to fill in, for Indsæt › Blok and the menus on the
// pages. Each is Markdown, with the CSS its named blocks need and any
// pictures it uses.

const pictures = require("./template-assets");

const MONTHS = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
function today() { const d = new Date(); return `${d.getDate()}\\. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }

function blocks() {
  return [
    { id: "letterhead", group: "Brev", name: "Brevhoved med logo", desc: "Logo til venstre, afsender til højre.",
      css: `brevhoved { margin-bottom: 2.5em; }\nbrevhoved th, brevhoved td { border: none; font-weight: 400; padding: 0; }\nbrevhoved th { font-size: 1pt; }\nbrevhoved img { width: 48mm; }\nbrevhoved table { width: 100%; font-size: 0.9em; color: #555555; }`,
      assets: [pictures.logo()],
      md: `:::: brevhoved\n::: table\n| | |\n|:--|--:|\n| ![Logo](asset:logo) | **Firmanavn** |\n| ^ | Adresse |\n| ^ | Postnummer og by |\n| ^ | Telefon og e-mail |\n:::\n::::` },
    { id: "address", group: "Brev", name: "Modtager", desc: "Navn og adresse på modtageren.",
      md: `Modtagerens navn\\\nAdresse\\\nPostnummer og by` },
    { id: "date", group: "Brev", name: "Dato til højre", desc: "Dagens dato i højre side.",
      css: `dato { text-align: end; margin-top: 1.5em; margin-bottom: 2em; }`,
      md: () => `::: dato\n${today()}\n:::` },
    { id: "signoff", group: "Brev", name: "Hilsen og underskrift", desc: "Med venlig hilsen, navn og titel.",
      css: `hilsen { margin-top: 2.2em; }`,
      md: `::: hilsen\nMed venlig hilsen\n\nDit navn\\\nTitel\n:::` },
    { id: "band", group: "Side", name: "Bånd til kanten", desc: "Farvet bånd i hele papirets bredde med overskrift.",
      md: `::: kant\n# Overskrift\n\nEn kort tekst i båndet.\n:::` },
    { id: "bandlogo", group: "Side", name: "Bånd med logo", desc: "Logo og titel i et bånd ud til kanten.",
      css: `kant img { width: 36mm; }\nkant th, kant td { border: none; padding: 0; font-weight: 400; color: #ffffff; }\nkant table { width: 100%; }`,
      assets: [pictures.logo()],
      md: `::: kant\n| ![Logo](asset:logo) | **Titel** |\n|:--|--:|\n:::` },
    { id: "pagebreak", group: "Side", name: "Sideskift", desc: "Det næste starter på en ny side.",
      md: `:: page-break` },
    { id: "toc", group: "Side", name: "Indholdsfortegnelse", desc: "Overskrifterne med sidetal. Fyldes ud af sig selv.",
      md: `::: indholdsfortegnelse\n:::` },
    { id: "note", group: "Bokse", name: "Faktaboks", desc: "Tekst i en boks med streg i siden.",
      md: `::: note\n**Godt at vide**\n\nSkriv det vigtige her.\n:::` },
    { id: "quote", group: "Bokse", name: "Citat", desc: "Et citat med kilde.",
      md: `> Skriv citatet her.\n>\n> — Navn, kilde` },
    { id: "intro", group: "Bokse", name: "Indledning", desc: "Lidt større tekst til at starte med.",
      css: `indledning { font-size: 1.12em; color: #444444; margin-bottom: 1.5em; }`,
      md: `::: indledning\nEn kort indledning, der fortæller, hvad det handler om.\n:::` },
    { id: "contact", group: "Bokse", name: "Kontakt", desc: "Navn, telefon og e-mail i en boks.",
      md: `::: note\n**Kontakt**\n\nNavn\\\nTelefon\\\nE-mail\n:::` },
    { id: "table", group: "Tabeller og lister", name: "Tabel", desc: "Tre kolonner og to rækker.",
      md: `| Kolonne 1 | Kolonne 2 | Kolonne 3 |\n|:--|:--|:--|\n|  |  |  |\n|  |  |  |` },
    { id: "schedule", group: "Tabeller og lister", name: "Tidsplan", desc: "Tid, hvad og hvem.",
      md: `| Tid | Hvad | Hvem |\n|:--|:--|:--|\n| 9.00 | Velkomst |  |\n| 9.30 |  |  |\n| 10.00 | Pause |  |` },
    { id: "checklist", group: "Tabeller og lister", name: "Tjekliste", desc: "Punkter, der kan krydses af.",
      md: `- [ ] Første punkt\n- [ ] Andet punkt\n- [ ] Tredje punkt` },
    { id: "steps", group: "Tabeller og lister", name: "Trin for trin", desc: "En nummereret liste.",
      md: `1. Første trin\n2. Andet trin\n3. Tredje trin` },
    { id: "picture", group: "Billeder", name: "Billede med tekst", desc: "Et billede med en billedtekst under.",
      css: `billedtekst { font-size: 0.88em; color: #555555; margin-top: 0.3em; }`,
      assets: [pictures.logo()],
      md: `![Beskriv billedet](asset:logo)\n\n::: billedtekst\nBilledtekst\n:::` },
    { id: "signup", group: "Formular", name: "Tilmelding", desc: "Navn, e-mail og et valg, der kan udfyldes i PDF'en.",
      md: `Navn: :field{name=navn}\n\nE-mail: :field{name=email}\n\nDeltager: :choice{name=deltager value=ja} Ja :choice{name=deltager value=nej} Nej` },
    { id: "consent", group: "Formular", name: "Samtykke", desc: "Afkrydsning og underskriftslinje.",
      md: `:check{name=samtykke} Jeg giver samtykke til det ovenstående.\n\nDato: :field{name=dato}\n\nUnderskrift: :field{name=underskrift}` },
  ];
}

module.exports = { blocks };
