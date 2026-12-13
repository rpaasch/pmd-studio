// A table of contents that keeps itself up to date.
//
// In the editor it is just an empty directive:
//
//   ::: indholdsfortegnelse
//   :::
//
// When the file is written, the directive is filled with a table of links and
// page references (:page{of=id}) to the headings of level 2 and 3, and every
// heading that is listed gets an id if it has none. Page numbers then come
// from the layout itself. When a file is opened, the table is taken out
// again, so the editor shows only the directive.

const NAME = "indholdsfortegnelse";
const OPEN = new RegExp(`^:{3,}\\s*${NAME}\\b(.*)$`);
const NBSP = "\u00A0";

function slug(text) {
  const s = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z]/.test(s) ? s : "afsnit-" + (s || "x");
}

/** The heading's text without markup, links or its attribute block. */
function plainHeading(text) {
  return text
    .replace(/\s*\{[^}]*\}\s*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\\(.)/g, "$1")
    .trim();
}

function escCell(text) {
  return text.replace(/[\\`*[\]|{}]/g, "\\$&").replace(/(^|[^\p{L}\p{N}:\\])(:)(?=[a-z])/gu, "$1\\:");
}

/** Finds the directive. Returns {start, end} line indexes (end = closing line) or null. */
function find(lines) {
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^`{3,}/.test(lines[i])) fence = !fence;
    if (fence) continue;
    const m = OPEN.exec(lines[i]);
    if (!m) continue;
    for (let j = i + 1; j < lines.length; j++) if (/^:{3,}\s*$/.test(lines[j])) return { start: i, end: j, attrs: m[1] };
    return { start: i, end: -1, attrs: m[1] };
  }
  return null;
}

/** Takes the generated table out, leaving the empty directive. */
function collapse(body) {
  const lines = body.split("\n");
  const t = find(lines);
  if (!t || t.end < 0) return body;
  lines.splice(t.start + 1, t.end - t.start - 1);
  return lines.join("\n");
}

/**
 * Fills the directive. Returns {body, at, added}: `at` is the index of the
 * directive's first line and `added` how many lines were put in after it
 * (for mapping line numbers back to the editor).
 */
function expand(body) {
  const lines = body.split("\n");
  const t = find(lines);
  if (!t || t.end < 0) return { body, at: -1, added: 0 };
  // Levels: {niveauer=2} for level 2 only; default 2 and 3.
  const deepest = /niveauer\s*=\s*"?2"?/.test(t.attrs) ? 2 : 3;

  const ids = new Set([...body.matchAll(/\{[^}]*#([a-z][\w.-]*)/g)].map((m) => m[1]));
  const rows = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (i > t.start && i < t.end) continue;
    if (/^`{3,}/.test(lines[i])) fence = !fence;
    if (fence) continue;
    const m = /^(#{2,6}) (.+)$/.exec(lines[i]);
    if (!m || m[1].length > deepest) continue;
    const text = plainHeading(m[2]);
    if (!text || /^indhold(sfortegnelse)?$/i.test(text)) continue;
    let id = (/\{[^}]*#([a-z][\w.-]*)[^}]*\}\s*$/.exec(m[2]) || [])[1];
    if (!id) {
      const base = slug(text);
      id = base;
      for (let k = 2; ids.has(id); k++) id = base + "-" + k;
      ids.add(id);
      const attrs = /(\s*)\{([^}]*)\}\s*$/.exec(m[2]);
      lines[i] = attrs && /^[#.\w=\s"-]*$/.test(attrs[2])
        ? lines[i].replace(/\{([^}]*)\}\s*$/, (_, inner) => `{#${id} ${inner.trim()}}`)
        : `${m[1]} ${m[2]} {#${id}}`;
    }
    rows.push(`| [${escCell(text)}](#${id}) | :page{of=${id}} |` + (m[1].length > 2 ? " {.niveau-3}" : ""));
  }
  const table = rows.length ? ["| Afsnit | Side |", "|:--|--:|", ...rows] : ["Ingen overskrifter endnu."];
  lines.splice(t.start + 1, t.end - t.start - 1, ...table);
  return { body: lines.join("\n"), at: t.start, added: table.length - (t.end - t.start - 1) };
}

/** The CSS a table of contents needs, if the style has none of its own. */
const CSS = [
  "indholdsfortegnelse table { width: 100%; }",
  "indholdsfortegnelse th, indholdsfortegnelse td { border: none; padding: 2pt 0; }",
  "indholdsfortegnelse .niveau-3 td { padding-inline-start: 14pt; font-size: 0.95em; }",
];

module.exports = { NAME, expand, collapse, find, CSS };
