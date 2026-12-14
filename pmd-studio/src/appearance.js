// The look settings of the Tilpas panel: page, type, colours, page numbers and headers, set with
// menus. The settings are kept as JSON in a comment at the top of a block of
// CSS that the tab writes at the end of the style section, so a file opened
// again shows the same choices, and CSS written by hand above it is kept.

const START = "/* pmd-studio ";
const END = "/* /pmd-studio */";

const DEFAULTS = {
  size: "A4",
  landscape: false,
  margin: 25,
  bodyFont: "serif",
  headingFont: "same",
  fontSize: 11,
  lineHeight: 1.45,
  align: "start",
  paragraphs: "space",
  accent: "#1d1d1f",
  pageNumbers: "bottom-center",
  pageFormat: "n-af-m",
  firstPage: true,
  header: "none",
  footerText: "",
  tables: "lines",
  numbers: "da",
};

const FAMILY = { serif: "Noto Serif", sans: "Noto Sans" };

function parse(style) {
  const i = style.indexOf(START);
  if (i < 0) return null;
  const j = style.indexOf("*/", i);
  try {
    const json = style.slice(i + START.length, j).replace(/—.*$/s, "").trim();
    return { ...DEFAULTS, ...JSON.parse(json) };
  } catch {
    return null;
  }
}

function strip(style) {
  const i = style.indexOf(START);
  if (i < 0) return style;
  const j = style.indexOf(END, i);
  const end = j < 0 ? style.length : j + END.length;
  return (style.slice(0, i) + style.slice(end)).replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
}

const FB = ', "DejaVu Sans"'; // the symbols fallback, embedded only when the text needs it
const q = (text) => '"' + String(text).replace(/["\\\n\r]/g, "") + '"';
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : "#1d1d1f");

/** The CSS for a set of settings. `meta` is [[key, value], ...]. */
function css(st, meta = []) {
  const has = (k) => meta.some(([key, v]) => key === k && v);
  const body = FAMILY[st.bodyFont] || FAMILY.serif;
  const head = st.headingFont === "same" ? body : FAMILY[st.headingFont] || body;
  const accent = hex(st.accent);
  const L = [];

  // Page, header and footer
  const size = st.size + (st.landscape ? " landscape" : "");
  const boxes = {};
  if (st.pageNumbers !== "none") {
    const formats = {
      n: ["counter(page)"],
      "side-n": ['"Side "', "counter(page)"],
      "n-af-m": ["counter(page)", '" / "', "counter(pages)"],
      "side-n-af-m": ['"Side "', "counter(page)", '" af "', "counter(pages)"],
    };
    boxes[st.pageNumbers] = (formats[st.pageFormat] || formats.n).join(" ");
  }
  if (st.header === "title" || st.header === "title-date") {
    boxes["top-left"] = "meta(title)";
    if (st.header === "title-date" && has("date")) boxes["top-right"] = boxes["top-right"] || "meta(date)";
  }
  if (st.footerText && st.footerText.trim()) {
    const pos = st.pageNumbers === "bottom-left" ? "bottom-right" : "bottom-left";
    boxes[pos] = boxes[pos] || q(st.footerText.trim());
  }
  L.push(`@page {`, `  size: ${size};`, `  margin: ${Number(st.margin) || 25}mm;`);
  for (const [pos, content] of Object.entries(boxes))
    L.push(`  @${pos} { content: ${content}; font-family: ${q(body)}${FB}; font-size: 8.5pt; color: #6b6b6b; }`);
  L.push(`}`);
  if (!st.firstPage && Object.keys(boxes).length) {
    L.push(`@page :first { ${Object.keys(boxes).map((p) => `@${p} { content: none; }`).join(" ")} }`);
  }

  // Text
  L.push(
    `body { font-family: ${q(body)}${FB}; font-size: ${Number(st.fontSize) || 11}pt; line-height: ${Number(st.lineHeight) || 1.45}; text-align: ${st.align === "justify" ? "justify" : "start"}; }`,
    `h1, h2, h3, h4, h5, h6 { font-family: ${q(head)}${FB}; text-align: start; }`,
    `h1, h2, h3 { color: ${accent}; }`,
    `a { color: ${accent}; }`,
    `note { border-inline-start: 2pt solid ${accent}; padding: 6pt 10pt; background-color: #f4f4f2; }`,
    // A band to the edges of the paper: as wide as the page, with the margin inside it.
    `kant { margin: 0 -${Number(st.margin) || 25}mm; padding: 7mm ${Number(st.margin) || 25}mm; background-color: ${accent}; color: #ffffff; }`,
    `kant h1, kant h2, kant h3, kant a { color: #ffffff; }`,
    `pre, code { font-family: "Noto Sans Mono"${FB}; font-size: 0.88em; font-style: normal; }`,
    `pre { background-color: #f4f4f1; padding: 6pt 8pt; line-height: 1.3; text-align: start; }`
  );
  if (st.paragraphs === "indent") {
    L.push(`p { margin-top: 0; margin-bottom: 0; text-indent: 1.4em; }`, `li p, td p, th p { text-indent: 0; }`);
  }

  // Tables
  if (st.tables === "lines") {
    L.push(`th, td { padding: 3pt 7pt; border-bottom: 0.5pt solid #c8c8c8; }`, `th { border-bottom: 0.8pt solid #333; }`);
  } else if (st.tables === "grid") {
    L.push(`th, td { padding: 3pt 7pt; border: 0.5pt solid #999; }`, `th { background-color: #f0f0ee; }`);
  } else {
    L.push(`th, td { padding: 2pt 7pt; border: none; }`);
  }
  if (st.numbers === "da") L.push(`table { number-decimal: ","; number-group: "."; }`);

  return L.join("\n");
}

function block(st, meta) {
  const json = JSON.stringify(st).replace(/\*\//g, "* /");
  return `${START}${json} — styres fra menuen Tilpas */\n${css(st, meta)}\n${END}`;
}

/** The style with the managed block put in (or replaced) at the end. */
function apply(style, st, meta) {
  const rest = strip(style);
  return (rest ? rest + "\n\n" : "") + block(st, meta) + "\n";
}

module.exports = { DEFAULTS, parse, strip, css, block, apply };
