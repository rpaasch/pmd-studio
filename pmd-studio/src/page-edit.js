// Editing on the pages: which block of the source each word on a page comes
// from, and the conversion between a block's inline content and the small
// rich-text editor that opens over it.
//
// pmd-rs gives the document structure with a source line for every block, and
// the words of each page with their positions, but no link between the two.
// The words are matched to the blocks' text in reading order; running heads,
// page numbers and list markers do not match and are skipped.

const SHY = "­";
// Inline content the rich editor can show and write back without loss.
const RICH = new Set(["text", "strong", "emph", "code", "link", "softbreak", "hardbreak"]);

function inlineText(content) {
  let s = "";
  for (const n of content || []) {
    if (n.type === "text" || n.type === "code") s += n.text || "";
    else if (n.type === "softbreak" || n.type === "hardbreak") s += " ";
    else if (n.content) s += inlineText(n.content);
    else if (typeof n.text === "string") s += n.text;
    else if (typeof n.value === "string") s += n.value;
  }
  return s;
}
function allText(node) {
  if (Array.isArray(node)) return node.map(allText).join(" ");
  if (!node || typeof node !== "object") return "";
  let s = typeof node.text === "string" ? node.text : "";
  for (const [k, v] of Object.entries(node)) if (k !== "text" && v && typeof v === "object") s += " " + allText(v);
  return s;
}
const isRich = (content) => (content || []).every((n) => RICH.has(n.type) && (!n.content || isRich(n.content)));
const hasAttrs = (b) => b.id || (b.attrs && Object.keys(b.attrs).length) || (b.classes && b.classes.length);

/** The editable units of a document body (from pmd.json().body), in order. */
function units(body) {
  const out = [];
  let tables = 0;
  const walk = (blocks, ctx) => {
    for (const b of blocks || []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "paragraph" || b.type === "heading") {
        const rich = isRich(b.content) && !(b.type === "paragraph" && hasAttrs(b));
        out.push({ kind: rich ? "rich" : "raw", type: b.type, level: b.level, line: b.line, content: b.content, text: inlineText(b.content), ctx });
      } else if (b.type === "list") {
        for (const item of b.items || []) walk(item, { list: b.ordered ? "ol" : "ul" });
      } else if (b.type === "directive" && b.name === "table") {
        walk((b.children || []).filter((c) => c.type === "table"), ctx);
      } else if (b.type === "quote" || (b.type === "directive" && (b.children || []).length)) {
        walk(b.children, ctx);
      } else if (b.type === "table") {
        // Every cell is a unit of its own, with its row and column.
        const table = ++tables;
        const rows = [...(b.head || []).map((r) => ({ ...r, head: true })), ...(b.rows || [])];
        rows.forEach((r, ri) => (r.cells || []).forEach((cell, ci) => {
          if (!Array.isArray(cell)) return; // joined to its neighbour
          out.push({ kind: isRich(cell) ? "rich" : "raw", type: "cell", line: r.line, table, row: ri, col: ci, head: !!r.head,
            cols: b.align ? b.align.length : (r.cells || []).length, content: cell, text: inlineText(cell), ctx });
        }));
      } else if (b.line) {
        const text = allText(b).trim();
        if (text) out.push({ kind: "raw", type: b.type, line: b.line, text, ctx });
      }
    }
  };
  walk(body, null);
  return out;
}

const FENCE = /^\s*(:{2,}|%PMD)/;
const STARTS = /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/;

/**
 * Gives each unit its source range: `s` and `e` are 0-based indexes into
 * `lines` (the body as laid out). `first` is the file line of lines[0].
 */
function locate(list, lines, first) {
  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    const s = u.line - first;
    const next = i + 1 < list.length ? list[i + 1].line - first : lines.length;
    let e = s;
    if (u.type === "cell") {
      // one line
    } else if (u.type === "paragraph" || u.type === "heading") {
      if (u.type === "paragraph") {
        while (e + 1 < next && e + 1 < lines.length && lines[e + 1].trim() && !FENCE.test(lines[e + 1]) && !STARTS.test(lines[e + 1])) e++;
      }
    } else {
      e = Math.min(next, lines.length) - 1;
      while (e > s && (!lines[e].trim() || FENCE.test(lines[e]))) e--;
    }
    u.s = s; u.e = e;
  }
  return list;
}

const norm = (w) => w.replaceAll(SHY, "").replace(/\s+/g, "");

/**
 * Finds where each unit sits on the pages. `pages` is [{words}] from
 * pmd.text(i); words are [face, x, baseline, size, text]. Words in the
 * top and bottom margins (running heads, page numbers) are left out.
 * Adds `boxes` [{page, x0, y0, x1, y1, size}] to each unit.
 */
function place(list, pages, { width, height, margin = 56 }) {
  let stream = "";
  const owner = [];
  list.forEach((u, i) => {
    const t = norm(u.text);
    stream += t;
    for (let k = 0; k < t.length; k++) owner.push(i);
  });
  for (const u of list) u.boxes = [];
  let cur = 0;
  pages.forEach((p, pi) => {
    for (const [, x, base, size, text] of p.words || []) {
      if (base < margin * 0.85 || base > height - margin * 0.6) continue;
      let w = norm(text);
      if (!w) continue;
      let at = stream.indexOf(w, cur);
      if ((at < 0 || at - cur > 24) && /-$/.test(w)) { w = w.slice(0, -1); at = w ? stream.indexOf(w, cur) : -1; }
      if (at < 0 || at - cur > 24) continue;
      cur = at + w.length;
      const u = list[owner[at]];
      const x1 = Math.min(width - margin * 0.5, x + text.length * size * 0.56);
      const y0 = base - size * 0.95, y1 = base + size * 0.3;
      const last = u.boxes[u.boxes.length - 1];
      if (last && last.page === pi) {
        last.x0 = Math.min(last.x0, x); last.y0 = Math.min(last.y0, y0);
        last.x1 = Math.max(last.x1, x1); last.y1 = Math.max(last.y1, y1);
        last.size = Math.max(last.size, size);
      } else u.boxes.push({ page: pi, x0: x, y0, x1, y1, size });
    }
  });
  grid(list);
  return list;
}

// Empty cells have no words to find them by: they get the columns' and the
// rows' extent from their neighbours.
function grid(list) {
  const byTable = new Map();
  for (const u of list) if (u.type === "cell") {
    if (!byTable.has(u.table)) byTable.set(u.table, []);
    byTable.get(u.table).push(u);
  }
  for (const cells of byTable.values()) {
    const cols = new Map(), rows = new Map();
    for (const u of cells) for (const b of u.boxes) {
      const c = cols.get(u.col) || { x0: Infinity, x1: -Infinity };
      c.x0 = Math.min(c.x0, b.x0); c.x1 = Math.max(c.x1, b.x1); cols.set(u.col, c);
      const r = rows.get(u.row) || { page: b.page, y0: Infinity, y1: -Infinity, size: b.size };
      if (r.page === b.page) { r.y0 = Math.min(r.y0, b.y0); r.y1 = Math.max(r.y1, b.y1); }
      rows.set(u.row, r);
    }
    const nRows = Math.max(...cells.map((u) => u.row)) + 1;
    const nCols = Math.max(...cells.map((u) => u.col)) + 1;
    // Rows with no text: between their neighbours, or one line below the last.
    for (let r = 0; r < nRows; r++) {
      if (rows.has(r)) continue;
      const prev = rows.get(r - 1);
      if (!prev) continue;
      const hgt = prev.y1 - prev.y0;
      rows.set(r, { page: prev.page, y0: prev.y1 + hgt * 0.35, y1: prev.y1 + hgt * 1.35, size: prev.size });
    }
    // Columns with no text: after the one before, as wide as the gap allows.
    for (let c = 0; c < nCols; c++) {
      if (cols.has(c)) continue;
      const prev = cols.get(c - 1), next = [...cols.entries()].filter(([k]) => k > c).sort((a, b) => a[0] - b[0])[0];
      const x0 = prev ? prev.x1 + 6 : next ? next[1].x0 - 60 : 0;
      const x1 = next ? next[1].x0 - 6 : x0 + 60;
      cols.set(c, { x0, x1: Math.max(x1, x0 + 20) });
    }
    // Every cell is as wide as its column, so a tap between words finds it.
    for (const u of cells) {
      const c = cols.get(u.col), r = rows.get(u.row);
      if (!c || !r) continue;
      u.boxes = [{ page: r.page, x0: c.x0, y0: r.y0, x1: c.x1, y1: r.y1, size: r.size }];
    }
  }
}

/** The unit at a point on a page, or the nearest one on the same lines. */
function hit(list, page, x, y) {
  let best = null, dist = Infinity;
  list.forEach((u, i) => {
    for (const b of u.boxes || []) {
      if (b.page !== page) continue;
      const dy = y < b.y0 ? b.y0 - y : y > b.y1 ? y - b.y1 : 0;
      const dx = x < b.x0 ? b.x0 - x : x > b.x1 ? x - b.x1 : 0;
      const d = dy * 3 + dx;
      if (d < dist) { dist = d; best = i; }
    }
  });
  return dist <= 30 ? best : null;
}

// ---------------------------------------------------------------- inline ⇄ HTML

const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** HTML for the rich editor from inline content. */
function toHtml(content) {
  let s = "";
  for (const n of content || []) {
    if (n.type === "text") s += escHtml((n.text || "").replaceAll(SHY, ""));
    else if (n.type === "softbreak") s += " ";
    else if (n.type === "hardbreak") s += "<br>";
    else if (n.type === "strong") s += "<b>" + toHtml(n.content) + "</b>";
    else if (n.type === "emph") s += "<i>" + toHtml(n.content) + "</i>";
    else if (n.type === "code") s += "<code>" + escHtml(n.text || "") + "</code>";
    else if (n.type === "link") s += '<a href="' + escHtml(n.target || "") + '">' + toHtml(n.content) + "</a>";
  }
  return s;
}

function escMd(text) {
  return text
    .replace(/[\\`*_[\]{}<]/g, "\\$&")
    .replace(/&(?=#?\w+;)/g, "\\&")
    .replace(/(^|[^\p{L}\p{N}:\\])(:)(?=[a-z])/gu, "$1\\:");
}
// Markdown delimiters do not work with spaces just inside them.
function wrap(mark, inner) {
  const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return m[2] ? m[1] + mark + m[2] + mark + m[3] : inner;
}

/** Markdown for the content of the rich editor (a DOM node). One line. */
function toMd(node) {
  let s = "";
  for (const c of node.childNodes) {
    // A line break typed in the editor can be a newline in the text (white-space: pre-wrap).
    if (c.nodeType === 3) { s += c.data.split("\n").map((t) => escMd(t.replace(/[\s\u00a0]+/g, " "))).join("\\\n"); continue; }
    if (c.nodeType !== 1) continue;
    const tag = c.nodeName;
    const st = c.getAttribute && (c.getAttribute("style") || "");
    if (tag === "BR") s += c.nextSibling ? "\\\n" : "";
    else if (tag === "CODE") s += "`" + c.textContent.replace(/`/g, "") + "`";
    else if (tag === "A" && c.getAttribute("href")) s += "[" + toMd(c) + "](" + c.getAttribute("href").replace(/[()\s]/g, encodeURIComponent) + ")";
    else if (tag === "B" || tag === "STRONG" || /font-weight:\s*(bold|[6-9]00)/.test(st)) s += wrap("**", toMd(c));
    else if (tag === "I" || tag === "EM" || /font-style:\s*italic/.test(st)) s += wrap("*", toMd(c));
    else if (tag === "DIV" || tag === "P") s += " " + toMd(c);
    else s += toMd(c);
  }
  return s;
}
function clean(md) {
  // Each line of a paragraph with line breaks on its own.
  return md.split("\n").map((l, i, all) => {
    l = l.replace(/ {2,}/g, " ").trim();
    if (i < all.length - 1 && !l.endsWith("\\")) l += "\\";
    // Text that would start another kind of block.
    return l.replace(/^(#{1,6}\s|[-+]\s|\d+[.)]\s|>|%|\||:::)/, "\\$1");
  }).filter((l, i, all) => l && !(l === "\\" && i === all.length - 1)).join("\n").replace(/\\$/, "");
}

// What stays around the text when a line is rewritten: list markers, quote
// marks and heading hashes before it, an attribute block after a heading.
const PREFIX = /^(\s*(?:>\s?)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?(?:#{1,6}\s+)?)/;
function prefixOf(line) { return (line.match(PREFIX) || ["", ""])[1]; }
function suffixOf(line) { const m = line.match(/\s+\{[^{}]*\}\s*$/); return m ? m[0].trimEnd() : ""; }
/** The prefix for a new item after this one: the next number in a numbered list. */
function nextPrefix(prefix) {
  return prefix.replace(/#{1,6}\s+$/, "").replace(/(\d+)([.)])/, (m, n, p) => String(Number(n) + 1) + p).replace(/\[[xX]\]/, "[ ]");
}

module.exports = { grid, units, locate, place, hit, toHtml, toMd, clean, prefixOf, suffixOf, nextPrefix, escMd, inlineText };
