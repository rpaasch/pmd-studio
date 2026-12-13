# pmd-tools

Små værktøjer til [Portable Markdown](https://github.com/portable-markdown/spec) (PMD 0.1).

| Kommando | Hvad den gør |
|:--|:--|
| `md2pmd` | Laver almindelig Markdown (CommonMark, GitHub-udvidelser, YAML front matter) om til gyldig PMD med indlejrede fonte og billeder. |
| `hyphenate` | Indsætter bløde bindestreger (U+00AD) med dansk orddeling, så justeret tekst ikke får store huller. |
| `collect` | Samler svarene fra mange udfyldte PMD-formularer i én CSV-fil. |
| `check` | Tjekker filer med referenceimplementeringen. Dokumentet bliver også sat op, så fejl som manglende fonte kommer med. |
| `pdf` | Laver en PDF. |

Referenceimplementeringen [pmd-rs](https://github.com/portable-markdown/pmd-rs) følger med som WebAssembly (`pmd.wasm`), så alt, værktøjet skriver, er tjekket af den samme kode, som tegner siderne.

## Installation

Kræver Node 18 eller nyere. Der er ingen afhængigheder at installere.

```sh
node dist/pmd-tools.js help
# eller som kommando:
npm install -g .
pmd-tools help
```

## md2pmd

```sh
pmd-tools md2pmd referat.md --hyphenate
```

- Front matter giver metadata: `title`, `author`/`authors`, `date`, `lang`, `description`/`subject`, `tags`/`keywords`. Uden titel bruges den første overskrift.
- Lokale billeder (PNG, JPEG, SVG) og billeder fra nettet bliver indlejret. Andre formater udelades med en advarsel.
- Links til overskrifter (`#beslutninger`) virker, fordi de overskrifter, der linkes til, får et id. Relative links til andre filer fjernes, fordi PMD kræver absolutte links.
- Tjeklister (`- [ ]`) bliver til rigtige afkrydsningsfelter i formularen. Med `--tasks text` bliver de i stedet til `[x]`/`[ ]`.
- Fodnoter samles i en `footnote`-sektion sidst med links frem og tilbage.
- Linjer, der i PMD ville starte noget andet end i Markdown (`2. `, `| `, `::: `, `:navn[…]`, `%PMD:` osv.), bliver escapet.
- Kun de fontvarianter, dokumentet faktisk bruger, bliver indlejret. Værktøjet spørger pmd-rs, hvad der mangler.
- Ikke i PMD 0.1: gennemstregning, rå HTML og matematik. De bliver til almindelig tekst eller kode, eller udelades, med en advarsel.

En kodeblok med en linje, der starter med `%PMD:`, kan ikke skrives i PMD 0.1. Linjen ville blive læst som en sektionsmarkør, og en backslash ville blive vist i koden. Værktøjet sætter et usynligt WORD JOINER-tegn (U+2060) foran og advarer om det.

## hyphenate

```sh
pmd-tools hyphenate brev.pmd -o brev.pmd
pmd-tools hyphenate brev.pmd --remove -o brev.pmd   # fjern igen
```

Værktøjet bruger Liang-algoritmen (som TeX og LibreOffice) med de danske mønstre fra LibreOffice, plus to regler: et stykke skal have mindst to bogstaver og en vokal (så det ikke bliver `fravær-s-samtale`), og der skal være mindst tre bogstaver efter den sidste bindestreg. Ord under seks bogstaver deles ikke.

Kun brødteksten ændres. Kode, links, attributter, direktiver, URL'er og ord, der indgår i en kommentars `quote`, får lov at stå. Bliver filen ugyldig, skrives intet.

Mønstrene er ikke perfekte på sammensatte ord (`lej-rskole`, `frik-varterer`). Brug `--right 4` eller `--min 8` for færre, men sikrere delinger.

## collect

```sh
pmd-tools collect svar/ -o svar.csv --labels
```

Hver fil bliver en række, og hvert felt en kolonne. Med `--labels` bruges teksten ved siden af feltet som kolonnenavn, ellers feltets `name`. Afkrydsningsfelter bliver til Ja/Nej. Filen er UTF-8 med BOM og semikolon (`--sep ","` for komma), så den åbner korrekt i dansk Excel og Numbers.

## Test

```sh
npm test
```

## Licens

MIT. Se `LICENSE` for de dele, der følger med: pmd-rs (MIT), Noto-fonte (OFL 1.1) og de danske orddelingsmønstre (LGPL).
