// Danish explanations of the problems pmd-rs reports, and tips for habits
// from other Markdown dialects that PMD reads differently.

const DA = {
  "bad-indent": "Linjen er rykket ind. I PMD må kun indhold i et listepunkt rykkes ind (to mellemrum under “- ”, tre under “1. ”). Fjern mellemrummene forrest.",
  "bad-list-marker": "Punktlister skrives med “- ” i PMD, ikke “* ” eller “+ ”.",
  "unclosed-fence": "En kodeblok (```) er ikke lukket. Tilføj en linje med ``` efter koden.",
  "missing-end": "Filen slutter ikke korrekt. Den er måske blevet afkortet.",
  "duplicate-id": "To elementer har samme id ({#…}). Giv dem forskellige navne.",
  "external-image": "Billeder skal ligge inde i filen. Brug Indsæt › Billede.",
  "unknown-asset": "Teksten henviser til et billede, der ikke findes under Filer.",
  "bad-base64": "En indlejret fil er beskadiget.",
  "bad-meta": "En oplysning under Info har et forkert format (fx dato som ÅÅÅÅ-MM-DD og sprog som “da”).",
  "bad-attribute": "En {…}-blok har et ugyldigt indhold.",
  "unknown-id": "Et link eller en sidehenvisning peger på et id, der ikke findes.",
  "bad-field": "Et formularfelt mangler navn, eller to felter har samme navn.",
  "bad-form": "Et gemt formularsvar passer ikke til felterne.",
  "bad-comment": "En kommentar peger på tekst, der ikke findes længere.",
  "bad-table": "En tabel er skrevet forkert, fx et forkert antal celler i en række.",
  "bad-column": "En kolonnedefinition i en tabel er forkert.",
  "bad-cell": "Et tal eller en dato i en tabel er skrevet forkert. Tal skrives med punktum og det rigtige antal decimaler, fx 1250.00.",
  "bad-formula": "En formel i en tabel kan ikke læses eller henviser til noget, der ikke findes.",
  "wrong-value": "Et tal i tabellen passer ikke med sin formel.",
  "bad-directive": "En :::-blok eller :navn{…} er skrevet forkert.",
  "relative-link": "Links skal være hele adresser som https://… eller pege på et afsnit med #id.",
  "too-deep": "Lister eller blokke er indlejret for mange niveauer.",
  "no-font": "Der mangler en indlejret skrift til noget af teksten.",
  "missing-glyph": "Et tegn findes ikke i de indlejrede skrifter. Erstat det, eller vælg en anden skrift.",
  "bad-font": "En indlejret skrift kan ikke bruges (kun almindelige TTF/OTF-filer).",
  "bad-image": "Et billede kan ikke læses eller har ingen størrelse.",
  "unknown-meta": "Sidehoved eller sidefod henviser til en oplysning, der ikke findes under Info.",
  "reserved-name": "En blok bruger et navn, som PMD selv bruger (fx p, table eller h1).",
  "overfull-line": "En tekst i sidehoved eller sidefod er for lang til siden.",
  "overfull-field": "Et svar er længere end feltet.",
  "unstable-reference": "Sidehenvisningerne kan ikke falde på plads. Flyt lidt tekst og prøv igen.",
  "stale-layout": "Den gemte opsætning passer ikke længere til teksten.",
  "section-order": "Filens afsnit står i forkert rækkefølge.",
  "unsupported-version": "Filen er lavet til en nyere version af PMD.",
  "unsupported-layout": "Filens gemte opsætning er lavet med en nyere version.",
  "bad-layout": "Filens gemte opsætning er beskadiget.",
  "bad-style": "Der er en fejl i stilen (Tilpas › Rediger CSS).",
};

function explain(p) {
  if (p.code === "missing-glyph") {
    const m = /`([^`]+)`/.exec(p.message || "");
    if (m) return `Tegnet “${m[1]}” findes ikke i de indbyggede skrifter. Emoji og visse sjældne tegn kan ikke bruges i PMD 0.1. Slet eller erstat tegnet.`;
  }
  if (p.code === "unsupported-script") return "Skriftsproget (fx arabisk, hindi eller thai) understøttes ikke i PMD 0.1.";
  return DA[p.code] || null;
}

/**
 * Habits from other Markdown that PMD reads as plain text. Returns tips with
 * a body line (1-based), a message and, where safe, a fix for that line.
 */
function lint(body) {
  const tips = [];
  const lines = body.split("\n");
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*`{3,}/.test(l)) { fence = !fence; return; }
    if (fence) return;
    if (/^\s*~{3,}/.test(l)) tips.push({ line: i + 1, code: "tip-tilde", message: "Kodeblokke skrives med ``` i PMD, ikke ~~~." , fix: (t) => t.replace(/^(\s*)~{3,}/, "$1```") });
    if (/(^|[\s(])_[^_\s][^_]*[^_\s]?_(?=[\s.,;:!?)]|$)/.test(l) && !/`/.test(l))
      tips.push({ line: i + 1, code: "tip-underscore", message: "_tekst_ bliver ikke kursiv i PMD. Brug *tekst*.", fix: (t) => t.replace(/(^|[\s(])_([^_\s][^_]*?)_(?=[\s.,;:!?)]|$)/g, "$1*$2*") });
    if (/~~[^~]+~~/.test(l)) tips.push({ line: i + 1, code: "tip-strike", message: "Gennemstregning (~~tekst~~) findes ikke i PMD 0.1 og vises som almindelig tekst.", fix: (t) => t.replace(/~~([^~]+)~~/g, "$1") });
    if (/^\s*(=+|-{2,})\s*$/.test(l) && i > 0 && lines[i - 1].trim() && !/^\s*---\s*$/.test(l))
      tips.push({ line: i + 1, code: "tip-setext", message: "Overskrifter skrives med # forrest i PMD, ikke ved at understrege med === eller ---." });
    if (/<br\s*\/?>/i.test(l)) tips.push({ line: i + 1, code: "tip-br", message: "HTML virker ikke i PMD. Skriv \\ sidst på linjen for et linjeskift.", fix: (t) => t.replace(/\s*<br\s*\/?>\s*/gi, "\\\n") });
    if (/^\s*[-*+] \[[ xX]\] /.test(l)) tips.push({ line: i + 1, code: "tip-task", message: "Tjeklister ([ ]) findes ikke i PMD. Brug Indsæt › Afkrydsning.", fix: (t) => t.replace(/^(\s*)[-*+] \[[ xX]\] /, "$1- ") });
  });
  return tips;
}

/** A fix for a problem pmd-rs reports, where one is safe. */
function fixFor(p) {
  // pmd-rs stops at the first such error, so this fix is applied to the whole text.
  if (p.code === "bad-list-marker") return Object.assign((t) => t.replace(/^(\s*)[*+] /, "$1- "), { wholeBody: true });
  if (p.code === "bad-indent") return (t) => t.replace(/^\s+/, "");
  return null;
}

module.exports = { explain, lint, fixFor };
