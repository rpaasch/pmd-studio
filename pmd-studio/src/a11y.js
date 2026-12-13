// The "Tjek" tab: accessibility checks and the reading order.
//
// A PMD document is read in the order it is written: the PDF's structure
// follows the body, and page furniture (headers, footers, page numbers) is
// marked as artifacts. So the reading order is the order of the Tekst tab,
// and this tab shows it as a screen reader meets it.

const SHY = /­/g;

function textOf(nodes) {
  if (!Array.isArray(nodes)) return "";
  let s = "";
  for (const n of nodes) {
    if (n.type === "text" || n.type === "code") s += n.text;
    else if (n.type === "softbreak" || n.type === "hardbreak") s += " ";
    else if (n.type === "image") s += n.alt ? `[billede: ${n.alt}]` : "";
    else if (n.type === "directive" && n.name === "field") s += "[tekstfelt]";
    else if (n.type === "directive" && (n.name === "check" || n.name === "choice")) s += "[afkrydsning]";
    else if (n.type === "directive" && n.name === "page") s += "[sidetal]";
    else if (n.content) s += textOf(n.content);
  }
  return s.replace(SHY, "");
}

// ---------------------------------------------------------------- colour
function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return 0;
  const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// ---------------------------------------------------------------- alt text
const FILENAME = /(\.(png|jpe?g|gif|svg|webp|heic)$)|^(img|dsc|dcim|pxl|image|screenshot|skærmbillede|billede|foto|photo)[\s_-]*\d*$/i;
const REDUNDANT = /^(billede|foto|fotografi|grafik|illustration|ikon|image|picture|photo)( af| of)?\b/i;

/** Advice about one alternative text, or null if it looks fine. */
function altAdvice(alt) {
  const a = (alt || "").trim();
  if (!a) return { level: "info", msg: "Pyntebillede: skærmlæsere springer det over. Er det meningen, er alt i orden. Ellers skal det beskrives." };
  if (FILENAME.test(a)) return { level: "warn", msg: `Beskrivelsen “${a}” ligner et filnavn. Skriv, hvad billedet viser.` };
  if (REDUNDANT.test(a)) return { level: "tip", msg: "Start ikke med “Billede af …”. Skærmlæseren siger selv, at det er et billede." };
  if (a.length > 250) return { level: "tip", msg: `Beskrivelsen er lang (${a.length} tegn). Hold den på et par sætninger, og læg detaljer i teksten.` };
  if (a.length < 4) return { level: "warn", msg: `“${a}” er for kort til at beskrive billedet.` };
  return null;
}

// ---------------------------------------------------------------- analysis
const VAGUE_LINK = /^(klik her|her|læs mere|link|mere|se her|click here|here|read more|https?:\/\/\S+)$/i;

/**
 * @param {object} json   pmd.json() of the document
 * @param {object} o      { meta, accent, toEditorLine(fileLine) -> editor line or null, fields }
 */
function analyze(json, o) {
  const order = [];
  const headings = [];
  const images = [];
  const links = [];
  const fakeHeadings = [];
  const manualLists = [];
  const caps = [];
  const layoutTables = [];
  let depth = 0;

  const L = (n) => (n && n.line ? o.toEditorLine(n.line) : null);

  const inline = (nodes, line) => {
    for (const n of nodes || []) {
      if (n.type === "image") images.push({ alt: n.alt || "", target: n.target, line });
      if (n.type === "link") links.push({ text: textOf(n.content).trim(), target: n.target, line });
      if (n.content) inline(n.content, line);
    }
  };

  const walk = (blocks, ctx = "") => {
    for (const b of blocks || []) {
      const line = L(b);
      switch (b.type) {
        case "heading": {
          const t = textOf(b.content).trim();
          headings.push({ level: b.level, text: t, line });
          order.push({ kind: "Overskrift " + b.level, text: t, line, level: b.level });
          inline(b.content, line);
          break;
        }
        case "paragraph": {
          const t = textOf(b.content).trim();
          const onlyImage = b.content.length === 1 && b.content[0].type === "image";
          order.push({ kind: onlyImage ? (b.content[0].alt ? "Billede" : "Pyntebillede (læses ikke op)") : ctx || "Afsnit", text: onlyImage ? b.content[0].alt : t, line, skip: onlyImage && !b.content[0].alt });
          inline(b.content, line);
          if (b.content.length === 1 && b.content[0].type === "strong" && t.length < 90 && !/[.:]$/.test(t))
            fakeHeadings.push({ text: t, line });
          if (/^\s*([•·▪◦‣]|\d+\))\s/.test(t)) manualLists.push({ text: t, line });
          const letters = t.replace(/[^A-Za-zÆØÅæøå]/g, "");
          if (letters.length > 25 && letters === letters.toUpperCase()) caps.push({ text: t, line });
          break;
        }
        case "list":
          order.push({ kind: b.ordered ? "Nummereret liste" : "Punktliste", text: `${b.items.length} punkter`, line });
          for (const item of b.items) walk(item, "Listepunkt");
          break;
        case "quote":
          order.push({ kind: "Citat", text: "", line });
          walk(b.children, "Citat");
          break;
        case "code":
          order.push({ kind: "Kode", text: b.text.split("\n")[0], line });
          break;
        case "table": {
          const head = (b.head || []).map((r) => r.cells.map((c) => textOf(c).trim()));
          order.push({ kind: "Tabel", text: `${(b.rows || []).length} rækker · ${head[0] ? head[0].filter(Boolean).join(", ") : ""}`, line });
          if (!head.length || head.every((r) => r.every((c) => !c))) layoutTables.push({ line });
          for (const r of [...(b.head || []), ...(b.rows || [])]) for (const c of r.cells) if (Array.isArray(c)) inline(c, line);
          break;
        }
        case "rule":
          break;
        case "directive":
          if (b.name === "page-break") break;
          if (b.name === "table" || b.name === "indholdsfortegnelse") { walk(b.children, ctx); break; }
          if (b.name === "column") break;
          depth++;
          walk(b.children, ctx);
          depth--;
          break;
        default:
          if (b.children) walk(b.children, ctx);
      }
    }
  };
  walk(json.body);

  const checks = [];
  const meta = (k) => (o.meta.find(([key]) => key === k) || [])[1] || "";

  checks.push({
    ok: !!meta("title"), title: "Dokumentet har en titel",
    detail: meta("title") ? `“${meta("title")}” vises i PDF'ens vindue og læses først op.` : "Giv dokumentet en titel under Info.",
  });
  checks.push({
    ok: /^[a-z]{2,3}(-|$)/i.test(meta("lang")), title: "Sproget er angivet",
    detail: meta("lang") ? `Sprog: ${meta("lang")}. Skærmlæseren udtaler teksten rigtigt.` : "Sæt sproget under Info (fx “da”), så skærmlæseren udtaler teksten rigtigt.",
  });

  // Headings
  const hItems = [];
  if (!headings.length) hItems.push({ line: null, msg: "Der er ingen overskrifter. Overskrifter er den vigtigste måde at finde rundt på." });
  else {
    if (headings[0].level !== 1) hItems.push({ line: headings[0].line, msg: `Den første overskrift er på niveau ${headings[0].level}. Start med én # (niveau 1).` });
    const h1 = headings.filter((x) => x.level === 1);
    if (h1.length > 1) hItems.push({ line: h1[1].line, msg: `Der er ${h1.length} overskrifter på niveau 1. Normalt har et dokument én.` });
    for (let i = 1; i < headings.length; i++)
      if (headings[i].level > headings[i - 1].level + 1)
        hItems.push({ line: headings[i].line, msg: `“${headings[i].text}” springer fra niveau ${headings[i - 1].level} til ${headings[i].level}. Brug ${"#".repeat(headings[i - 1].level + 1)}.` });
    for (const x of headings) if (!x.text) hItems.push({ line: x.line, msg: "En overskrift er tom." });
  }
  for (const f of fakeHeadings) hItems.push({ line: f.line, msg: `“${f.text}” ser ud som en overskrift, men er fed tekst. Brug # foran, hvis det er en overskrift.` });
  checks.push({ ok: !hItems.length, title: "Overskrifterne danner en struktur", detail: hItems.length ? "" : `${headings.length} overskrifter i rigtig rækkefølge.`, items: hItems });

  // Images
  const iItems = [];
  for (const im of images) {
    const adv = altAdvice(im.alt);
    if (adv) iItems.push({ line: im.line, msg: adv.msg, level: adv.level, image: im });
  }
  const missing = iItems.filter((x) => x.level !== "info").length;
  checks.push({
    ok: !missing, title: "Billederne er beskrevet",
    detail: images.length ? (missing ? "" : `${images.length} billede${images.length === 1 ? "" : "r"} med beskrivelse eller markeret som pynt.`) : "Dokumentet har ingen billeder.",
    items: iItems,
  });

  // Links
  const lItems = links.filter((l) => VAGUE_LINK.test(l.text)).map((l) => ({ line: l.line, msg: `Linkteksten “${l.text}” siger ikke, hvor linket fører hen. Skriv fx “Læs om skolens værdier”.` }));
  checks.push({ ok: !lItems.length, title: "Links siger, hvor de fører hen", detail: links.length ? (lItems.length ? "" : `${links.length} link${links.length === 1 ? "" : "s"} med sigende tekst.`) : "Dokumentet har ingen links.", items: lItems });

  // Lists, tables, capitals
  const sItems = [
    ...manualLists.map((x) => ({ line: x.line, msg: "En liste er skrevet med tegn som • eller 1). Brug “- ” eller “1. ”, så den læses op som en liste." })),
    ...layoutTables.map((x) => ({ line: x.line, msg: "En tabel har ingen overskriftsrække. Er den kun brugt til opstilling, så overvej almindelig tekst." })),
    ...caps.map((x) => ({ line: x.line, msg: "Lang tekst med STORE BOGSTAVER er svær at læse og kan blive stavet op." })),
  ];
  checks.push({ ok: !sItems.length, title: "Lister og tabeller er rigtige lister og tabeller", detail: sItems.length ? "" : "Ingen problemer fundet.", items: sItems });

  // Form fields
  if (o.fields && o.fields.length) {
    const fItems = o.fields.filter((f) => !f.label || f.label === f.name).map((f) => ({ line: null, msg: `Feltet “${f.name}” har ingen tekst ved siden af, som kan bruges som ledetekst.` }));
    checks.push({ ok: !fItems.length, title: "Formularfelterne har ledetekster", detail: fItems.length ? "" : `${o.fields.length} felter med ledetekst, som læses op.`, items: fItems });
  }

  // Colour contrast
  if (o.accent) {
    const c = contrast(o.accent, "#ffffff");
    checks.push({
      ok: c >= 4.5, title: "Farven på overskrifter og links har nok kontrast",
      detail: `Kontrast mod hvid: ${c.toFixed(1)}:1. ${c >= 4.5 ? "Kravet til almindelig tekst (4,5:1) er opfyldt." : c >= 3 ? "Nok til store overskrifter (3:1), men ikke til links i brødtekst (4,5:1). Vælg en mørkere farve under Udseende." : "For lidt. Vælg en mørkere farve under Udseende."}`,
    });
  }

  return { checks, order, headings, images };
}

module.exports = { analyze, altAdvice, contrast, textOf };
