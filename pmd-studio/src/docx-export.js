// Export a PMD document to Word (.docx).
//
// The document's structure comes from the reference implementation
// (pmd.json()), so the export reads exactly what PMD reads. The look comes
// from the Udseende settings, plus the simple rules of the document's own CSS
// for its directives (text-align, colour, size, background, page breaks).
//
// What changes on the way: Word lays pages out itself, so lines and page
// breaks can fall differently. Page references and the table of contents
// become Word fields (PAGEREF to a bookmark per id), which Word fills in when
// the document is opened.

import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, BorderStyle, ExternalHyperlink, InternalHyperlink, Bookmark, PageReference, ImageRun,
  Header, Footer, PageNumber, TabStopType, PageOrientation, CheckBox, ShadingType, PageBreak, LevelFormat,
  TableLayoutType, VerticalAlign, LineRuleType, SoftHyphen,
} from "docx";

const Look = require("./appearance");

const SHY = /­/g;
const PT = 20; // twips per point
const MM = 56.6929; // twips per millimetre
const PAGE = { A4: [210, 297], A5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6] };
const FAMILY = { serif: "Noto Serif", sans: "Noto Sans" };

// ---------------------------------------------------------------- small CSS reader
/** Reads rules whose selector is one element or class name: `afsender { text-align: end; }`. */
function simpleRules(css) {
  const rules = {};
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@page[^{]*\{(?:[^{}]|\{[^}]*\})*\}/g, "");
  for (const m of clean.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const d of m[2].split(";")) {
      const i = d.indexOf(":");
      if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    for (const sel of m[1].split(",").map((s) => s.trim())) {
      if (!/^\.?[a-z][a-z0-9-]*$/i.test(sel)) continue;
      rules[sel] = { ...(rules[sel] || {}), ...decls };
    }
  }
  return rules;
}
const hex = (c) => {
  if (!c) return undefined;
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) return m[1].toUpperCase();
  m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c);
  return m ? (m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toUpperCase() : undefined;
};
function sizeHalfPts(v, base) {
  if (!v) return undefined;
  let m = /^([\d.]+)pt$/.exec(v);
  if (m) return Math.round(Number(m[1]) * 2);
  m = /^([\d.]+)em$/.exec(v);
  if (m) return Math.round(Number(m[1]) * base * 2);
  m = /^([\d.]+)%$/.exec(v);
  if (m) return Math.round((Number(m[1]) / 100) * base * 2);
  return undefined;
}

// ---------------------------------------------------------------- images
function imageSize(type, bytes, text) {
  if (type === "image/png" && bytes.length > 24) {
    const v = new DataView(bytes.buffer, bytes.byteOffset);
    return [v.getUint32(16), v.getUint32(20)];
  }
  if (type === "image/jpeg") {
    let i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return [(bytes[i + 7] << 8) | bytes[i + 8], (bytes[i + 5] << 8) | bytes[i + 6]];
      i += 2 + len;
    }
  }
  if (type === "image/svg+xml") {
    const root = (/<svg[^>]*>/i.exec(text) || [""])[0];
    const unit = { px: 1, pt: 4 / 3, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, "": 1 };
    const len = (name) => {
      const m = new RegExp(`\\s${name}="([\\d.]+)(px|pt|in|mm|cm)?"`).exec(root);
      return m ? Number(m[1]) * unit[m[2] || ""] : null;
    };
    const w = len("width"), h = len("height");
    if (w && h) return [w, h];
    const vb = /viewBox="[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)"/.exec(root);
    if (vb) return [Number(vb[1]), Number(vb[2])];
  }
  return [300, 200];
}

export async function svgToPng(text, w, h) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const scale = 2;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------------------------------------------------------------- numbers
function formatNumber(raw, da) {
  if (!da || !/^-?\d+(\.\d+)?$/.test(raw)) return raw;
  const neg = raw.startsWith("-");
  const [int, frac] = raw.replace("-", "").split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (neg ? "-" : "") + grouped + (frac !== undefined ? "," + frac : "");
}

// ---------------------------------------------------------------- export
/**
 * @param {object} p
 *   json, meta [[k,v]], style (CSS text), form [[k,v]],
 *   assets Map id -> {type, bytes?, text?},
 *   fonts { "Noto Serif": {regular, bold, italic, boldItalic}, ... } (Uint8Array, any may be missing)
 * @returns {Promise<Blob>}
 */
export async function toDocx(p) {
  const st = Look.parse(p.style) || {
    ...Look.DEFAULTS,
    bodyFont: /body\s*\{[^}]*Noto Sans"/.test(p.style) ? "sans" : "serif",
  };
  const rules = simpleRules(p.style);
  const meta = (k) => (p.meta.find(([key]) => key === k) || [])[1] || "";
  const form = new Map(p.form || []);
  const bodyFont = FAMILY[st.bodyFont] || FAMILY.serif;
  const headFont = st.headingFont === "same" ? bodyFont : FAMILY[st.headingFont] || bodyFont;
  const mono = "Noto Sans Mono";
  const size = Number(st.fontSize) || 11;
  const accent = hex(st.accent) || "1D1D1F";
  const da = st.numbers === "da";
  // Links take the colour the document's own style gives them, as in the PDF.
  const linkColor = hex((rules.a || {}).color) || accent;

  // Page geometry
  let [pw, ph] = PAGE[st.size] || PAGE.A4;
  if (st.landscape) [pw, ph] = [ph, pw];
  const margin = (Number(st.margin) || 25) * MM;
  const contentTw = pw * MM - 2 * margin;
  const contentPx = (contentTw / PT) * (4 / 3);

  const bm = (id) => ("b_" + id.replace(/[^A-Za-z0-9_]/g, "_")).slice(0, 40);
  const numbering = [];
  let listCount = 0;
  const notes = [];

  // ---- inline
  function runs(nodes, fmt = {}) {
    const out = [];
    for (const n of nodes || []) out.push(...inline(n, fmt));
    return out;
  }
  // Soft hyphens from PMD's Danish hyphenation become Word's optional
  // hyphens, so long words break at the right place in every Word, also on
  // phones and tablets, which do not hyphenate by themselves.
  function text(t, fmt) {
    if (!t.includes("\u00AD")) return new TextRun({ text: t, ...fmt });
    const children = [];
    t.split("\u00AD").forEach((part, i) => { if (i) children.push(new SoftHyphen()); if (part) children.push(part); });
    return new TextRun({ ...fmt, children });
  }
  function inline(n, fmt) {
    switch (n.type) {
      // Runs of spaces collapse to one, as they do in the PDF.
      case "text": return [text(n.text.replace(/[ \t]{2,}/g, " "), fmt)];
      case "softbreak": return [text(" ", fmt)];
      case "hardbreak": return [new TextRun({ break: 1 })];
      case "emph": return runs(n.content, { ...fmt, italics: true });
      case "strong": return runs(n.content, { ...fmt, bold: true });
      case "code": return [text(n.text, { ...fmt, font: mono, size: Math.round(size * 2 * 0.88), shading: { type: ShadingType.CLEAR, fill: "F1F1EE" } })];
      case "link": {
        const kids = runs(n.content, { ...fmt, color: linkColor, underline: {} });
        if (n.target.startsWith("#")) return [new InternalHyperlink({ anchor: bm(n.target.slice(1)), children: kids })];
        if (!/^(https?:|mailto:|tel:)/i.test(n.target)) return kids;
        return [new ExternalHyperlink({ link: n.target, children: kids })];
      }
      case "image": return [imageRun(n)];
      case "directive": {
        const a = n.attrs || {};
        if (n.name === "page" && a.of) return [new PageReference(bm(a.of), { hyperlink: true })];
        if (n.name === "check") return [new CheckBox({ checked: form.get(a.name) === "yes" }), text(" ", fmt)];
        if (n.name === "choice") return [new CheckBox({ checked: form.get(a.name) === a.value }), text(" ", fmt)];
        if (n.name === "field") {
          const v = form.get(a.name);
          return [text(v ? v : " ".repeat(30), { ...fmt, underline: {} })];
        }
        if (n.name === "mark") return runs(n.content, { ...fmt, highlight: "yellow" });
        return runs(n.content, fmt);
      }
      default:
        return n.content ? runs(n.content, fmt) : [];
    }
  }
  const svgPng = new Map(); // asset id -> PNG fallback, drawn before the document is built
  function imageRun(n) {
    const id = n.target.replace(/^asset:/, "");
    const a = p.assets.get(id);
    if (!a) return text(n.alt || "", {});
    let [w, h] = imageSize(a.type, a.bytes || new Uint8Array(), a.text || "");
    if (w > contentPx) { h = (h * contentPx) / w; w = contentPx; }
    const altText = { name: id, description: n.alt || "", title: n.alt || "" };
    if (a.type === "image/svg+xml") {
      const png = svgPng.get(id);
      if (!png) return text("[" + (n.alt || id) + "]", {});
      return new ImageRun({ type: "svg", data: new TextEncoder().encode(a.text), fallback: { type: "png", data: png }, transformation: { width: w, height: h }, altText });
    }
    return new ImageRun({ type: a.type === "image/png" ? "png" : "jpg", data: a.bytes, transformation: { width: w, height: h }, altText });
  }

  // ---- blocks
  const spaceAfter = Math.round(size * 0.8 * PT);
  const paraBase = st.paragraphs === "indent"
    ? { spacing: { before: 0, after: 0 }, indent: { firstLine: Math.round(size * 1.4 * PT) } }
    : {};

  function styleOf(name) { return rules[name] || {}; }
  function paraFromCss(css, base = {}) {
    const o = { ...base };
    if (css["text-align"] === "end" || css["text-align"] === "right") o.alignment = AlignmentType.RIGHT;
    else if (css["text-align"] === "center") o.alignment = AlignmentType.CENTER;
    else if (css["text-align"] === "justify") o.alignment = AlignmentType.JUSTIFIED;
    const bg = hex(css["background-color"]);
    if (bg) o.shading = { type: ShadingType.CLEAR, fill: bg };
    return o;
  }
  function runFromCss(css) {
    const f = {};
    const c = hex(css.color); if (c) f.color = c;
    const s = sizeHalfPts(css["font-size"], size); if (s) f.size = s;
    if (css["font-weight"] === "700" || css["font-weight"] === "bold") f.bold = true;
    if (css["font-style"] === "italic") f.italics = true;
    return f;
  }

  function blocks(nodes, ctx) {
    const out = [];
    for (const n of nodes || []) out.push(...block(n, ctx));
    return out;
  }

  function para(content, ctx, extra = {}) {
    // Word stretches a justified line that ends in a line break, so such
    // paragraphs (addresses, signatures) are set flush left instead.
    const hasBreak = (content || []).some((c) => c.type === "hardbreak");
    const justified = st.align === "justify" && !(ctx.para && ctx.para.alignment);
    const fix = hasBreak && justified ? { alignment: AlignmentType.LEFT } : {};
    return new Paragraph({ ...paraBase, ...ctx.para, ...extra, ...fix, children: runs(content, ctx.run) });
  }

  function block(n, ctx) {
    switch (n.type) {
      case "heading": {
        const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
        const kids = runs(n.content, ctx.run);
        const children = n.id ? [new Bookmark({ id: bm(n.id), children: kids })] : kids;
        return [new Paragraph({ heading: levels[n.level - 1], alignment: ctx.para && ctx.para.alignment, children })];
      }
      case "paragraph":
        return [para(n.content, ctx, n.id ? {} : {})];
      case "code":
        return [new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: "F4F4F1" },
          spacing: { line: Math.round(size * 0.88 * 1.3 * PT), lineRule: LineRuleType.AT_LEAST, after: spaceAfter },
          indent: ctx.para && ctx.para.indent,
          children: n.text.split("\n").flatMap((l, i) => [...(i ? [new TextRun({ break: 1 })] : []), new TextRun({ text: l, font: mono, size: Math.round(size * 2 * 0.88) })]),
        })];
      case "quote":
        return blocks(n.children, { ...ctx, para: { ...ctx.para, indent: { left: 360 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: "BBBBBB", space: 8 } } }, run: { ...ctx.run, color: "444444" } });
      case "rule":
        return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } }, children: [] })];
      case "list": return list(n, ctx, 0);
      case "table": return [table(n, ctx, null)];
      case "directive": return directive(n, ctx);
      default:
        return n.children ? blocks(n.children, ctx) : [];
    }
  }

  function list(n, ctx, level) {
    let reference = "bullets";
    if (n.ordered) {
      reference = "ol-" + listCount++;
      numbering.push({
        reference,
        levels: [0, 1, 2, 3, 4, 5].map((l) => ({
          level: l, format: LevelFormat.DECIMAL, text: `%${l + 1}.`, start: l === 0 ? n.start || 1 : 1,
          alignment: AlignmentType.START, style: { paragraph: { indent: { left: 360 + 360 * l, hanging: 300 } } },
        })),
      });
    }
    const out = [];
    for (const item of n.items) {
      item.forEach((b, i) => {
        if (b.type === "list") { out.push(...list(b, ctx, level + 1)); return; }
        if (i === 0 && b.type === "paragraph") {
          out.push(new Paragraph({ ...ctx.para, numbering: { reference, level }, spacing: { after: 60 }, children: runs(b.content, ctx.run) }));
        } else {
          out.push(...block(b, { ...ctx, para: { ...ctx.para, indent: { left: 360 + 360 * (level + 1) } } }));
        }
      });
    }
    return out;
  }

  function table(n, ctx, dir) {
    const columns = dir ? (dir.children || []).filter((c) => c.type === "directive" && c.name === "column").map((c) => c.attrs || {}) : [];
    const headerCols = dir && dir.attrs && Number(dir.attrs["header-columns"]) || 0;
    const plainStyle = st.tables === "plain" || (dir && dir.name === "indholdsfortegnelse") || ctx.toc;
    const grid = st.tables === "grid";
    const line = { style: BorderStyle.SINGLE, size: 4, color: "C8C8C8" };
    const strong = { style: BorderStyle.SINGLE, size: 8, color: "333333" };
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const align = (i) => ({ right: AlignmentType.RIGHT, center: AlignmentType.CENTER }[n.align[i]] || AlignmentType.LEFT);
    const all = [...n.head.map((r) => ({ ...r, head: true })), ...n.rows.map((r) => ({ ...r, head: false }))];
    // Spans from joined cells: {join: "before"} and {join: "above"}.
    const ncol = n.align.length;
    const owner = all.map(() => new Array(ncol).fill(null));
    all.forEach((r, ri) => r.cells.forEach((c, ci) => {
      if (Array.isArray(c)) owner[ri][ci] = { ri, ci, cs: 1, rs: 1 };
      else if (c.join === "before") { owner[ri][ci] = owner[ri][ci - 1]; if (owner[ri][ci] && owner[ri][ci].ri === ri) owner[ri][ci].cs++; }
      else if (c.join === "above") { owner[ri][ci] = owner[ri - 1] && owner[ri - 1][ci]; if (owner[ri][ci] && owner[ri][ci].ci === ci) owner[ri][ci].rs++; }
    }));
    const rows = all.map((r, ri) => {
      const cells = [];
      r.cells.forEach((c, ci) => {
        const o = owner[ri][ci];
        if (!o || o.ri !== ri || o.ci !== ci) return;
        const isHead = r.head || ci < headerCols;
        const col = columns[ci] || {};
        let content = c;
        if (!r.head && col.type === "number" && c.length === 1 && c[0].type === "text") content = [{ type: "text", text: formatNumber(c[0].text, da) }];
        const borders = plainStyle ? { top: none, bottom: none, left: none, right: none }
          : grid ? { top: line, bottom: line, left: line, right: line }
          : { top: none, left: none, right: none, bottom: r.head ? strong : line };
        cells.push(new TableCell({
          columnSpan: o.cs > 1 ? o.cs : undefined,
          rowSpan: o.rs > 1 ? o.rs : undefined,
          borders,
          verticalAlign: VerticalAlign.CENTER,
          shading: grid && r.head ? { type: ShadingType.CLEAR, fill: "F0F0EE" } : undefined,
          margins: plainStyle ? { top: 30, bottom: 30, left: 0, right: 80 } : { top: 50, bottom: 50, left: 110, right: 110 },
          children: [new Paragraph({
            alignment: align(ci), spacing: { after: 0 },
            indent: r.classes && r.classes.includes("niveau-3") && ci === 0 ? { left: 280 } : undefined,
            children: runs(content, { ...ctx.run, ...(isHead ? { bold: true } : {}) }),
          })],
        }));
      });
      return new TableRow({ tableHeader: r.head, children: cells, cantSplit: true });
    });
    const full = plainStyle || (dir && /100%/.test((rules[dir.name] || {}).width || "")) || /100%/.test((rules.table || {}).width || "");
    return new Table({
      rows,
      width: full ? { size: 100, type: WidthType.PERCENTAGE } : undefined,
      layout: full ? TableLayoutType.FIXED : TableLayoutType.AUTOFIT,
    });
  }

  function directive(n, ctx) {
    const css = styleOf(n.name);
    const sub = { ...ctx, para: paraFromCss(css, ctx.para), run: { ...ctx.run, ...runFromCss(css) } };
    const out = [];
    if (css["break-before"] === "page") out.push(new Paragraph({ children: [new PageBreak()] }));
    if (n.id && n.name !== "page-break") out.push(new Paragraph({ spacing: { after: 0, before: 0, line: 20, lineRule: LineRuleType.EXACT }, children: [new Bookmark({ id: bm(n.id), children: [] })] }));
    const mt = /^([\d.]+)(mm|pt|em)$/.exec(css["margin-top"] || "");
    if (mt) {
      const tw = mt[2] === "mm" ? Number(mt[1]) * MM : mt[2] === "pt" ? Number(mt[1]) * PT : Number(mt[1]) * size * PT;
      if (tw > 200) out.push(new Paragraph({ spacing: { before: Math.round(tw), after: 0, line: 20, lineRule: LineRuleType.EXACT }, children: [] }));
    }
    switch (n.name) {
      case "page-break":
        out.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      case "table": {
        const t = (n.children || []).find((c) => c.type === "table");
        const caption = (n.children || []).filter((c) => c.type === "paragraph");
        const capIdx = (n.children || []).indexOf(caption[0]);
        const tIdx = (n.children || []).indexOf(t);
        const cap = caption.map((c) => new Paragraph({ spacing: { before: 80, after: spaceAfter }, children: runs(c.content, { italics: true, size: Math.round(size * 1.8), color: "555555" }) }));
        if (cap.length && capIdx < tIdx) out.push(...cap);
        if (t) out.push(table(t, sub, n));
        if (cap.length && capIdx > tIdx) out.push(...cap);
        else if (!cap.length) out.push(new Paragraph({ spacing: { after: spaceAfter / 2 }, children: [] }));
        break;
      }
      case "indholdsfortegnelse":
        for (const c of n.children || []) out.push(...(c.type === "table" ? [table(c, { ...sub, toc: true }, n)] : block(c, sub)));
        break;
      case "note":
        out.push(...blocks(n.children, { ...sub, para: { ...sub.para, shading: { type: ShadingType.CLEAR, fill: "F4F4F2" }, border: { left: { style: BorderStyle.SINGLE, size: 16, color: accent, space: 8 } }, indent: { left: 200, right: 200 } } }));
        break;
      case "footnote":
        out.push(...blocks(n.children, { ...sub, run: { ...sub.run, size: Math.round(size * 2 * 0.85) } }));
        break;
      case "figure":
        out.push(...blocks(n.children, { ...sub, para: { ...sub.para, alignment: AlignmentType.CENTER } }));
        break;
      default: {
        out.push(...blocks(n.children, sub));
      }
    }
    if (css["break-after"] === "page") out.push(new Paragraph({ children: [new PageBreak()] }));
    return out;
  }

  // SVG images need a PNG beside them for Word: draw them first.
  const svgIds = new Set();
  (function walk(x) {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") {
      if (x.type === "image" && x.target) {
        const id = x.target.replace(/^asset:/, "");
        if (p.assets.get(id) && p.assets.get(id).type === "image/svg+xml") svgIds.add(id);
      }
      Object.values(x).forEach(walk);
    }
  })(p.json.body);
  for (const id of svgIds) {
    const a = p.assets.get(id);
    const [w, h] = imageSize(a.type, new Uint8Array(), a.text);
    try { svgPng.set(id, await (p.svgToPng || svgToPng)(a.text, w, h)); } catch (e) { console.warn(e); }
  }

  const children = blocks(p.json.body, { para: {}, run: {} });

  // ---- header and footer
  const small = { size: 17, color: "6B6B6B", font: bodyFont };
  const numberRuns = () => {
    const f = st.pageFormat;
    const parts = f === "side-n" ? ["Side ", PageNumber.CURRENT]
      : f === "n-af-m" ? [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES]
      : f === "side-n-af-m" ? ["Side ", PageNumber.CURRENT, " af ", PageNumber.TOTAL_PAGES]
      : [PageNumber.CURRENT];
    return [new TextRun({ ...small, children: parts })];
  };
  const tabs = [{ type: TabStopType.CENTER, position: Math.round(contentTw / 2) }, { type: TabStopType.RIGHT, position: Math.round(contentTw) }];
  function bar(slots) {
    // slots: {left, center, right} arrays of runs
    const kids = [...(slots.left || []), new TextRun({ ...small, text: "\t" }), ...(slots.center || []), new TextRun({ ...small, text: "\t" }), ...(slots.right || [])];
    return new Paragraph({ tabStops: tabs, children: kids });
  }
  const top = {}, bottom = {};
  const pos = st.pageNumbers;
  if (pos && pos !== "none") {
    const [where, side] = pos.split("-");
    (where === "top" ? top : bottom)[side === "center" ? "center" : side] = numberRuns();
  }
  if (st.header === "title" || st.header === "title-date") {
    top.left = [new TextRun({ ...small, text: meta("title") })];
    if (st.header === "title-date" && meta("date") && !top.right) top.right = [new TextRun({ ...small, text: meta("date") })];
  }
  if (st.footerText) {
    const side = pos === "bottom-left" ? "right" : "left";
    if (!bottom[side]) bottom[side] = [new TextRun({ ...small, text: st.footerText })];
  }
  const hasTop = Object.keys(top).length, hasBottom = Object.keys(bottom).length;
  const headers = hasTop ? { default: new Header({ children: [bar(top)] }), ...(st.firstPage ? {} : { first: new Header({ children: [] }) }) } : undefined;
  const footers = hasBottom ? { default: new Footer({ children: [bar(bottom)] }), ...(st.firstPage ? {} : { first: new Footer({ children: [] }) }) } : undefined;

  // ---- fonts to embed
  const fonts = [];
  for (const [name, f] of Object.entries(p.fonts || {})) {
    if (!f || !f.regular) continue;
    if (![bodyFont, headFont, mono].includes(name)) continue;
    fonts.push({ name, data: f.regular, bold: f.bold, italic: f.italic, boldItalic: f.boldItalic });
  }

  const heading = (lvl, mult, colored) => ({
    id: "Heading" + lvl, name: "Heading " + lvl, basedOn: "Normal", next: "Normal", quickFormat: true,
    run: { font: headFont, size: Math.round(size * mult * 2), bold: true, color: colored ? accent : undefined },
    paragraph: { spacing: { before: Math.round(size * mult * 1.2 * PT), after: Math.round(size * mult * 0.5 * PT), line: Math.round(size * mult * 1.2 * PT), lineRule: LineRuleType.AT_LEAST }, keepNext: true, keepLines: true, alignment: AlignmentType.LEFT },
  });

  const doc = new Document({
    creator: meta("author") || "PMD Studio",
    title: meta("title"),
    subject: meta("subject"),
    keywords: p.meta.filter(([k]) => k === "keyword").map(([, v]) => v).join(", "),
    features: { updateFields: true },
    hyphenation: { autoHyphenation: true },
    fonts: fonts.length ? fonts : undefined,
    styles: {
      default: {
        document: {
          run: { font: bodyFont, size: Math.round(size * 2), language: { value: ({ da: "da-DK", en: "en-GB", sv: "sv-SE", nb: "nb-NO", no: "nb-NO", de: "de-DE" })[meta("lang")] || meta("lang") || "da-DK" } },
          paragraph: {
            spacing: { after: spaceAfter, line: Math.round((Number(st.lineHeight) || 1.45) * size * PT), lineRule: LineRuleType.AT_LEAST },
            alignment: st.align === "justify" ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
          },
        },
        hyperlink: { run: { color: accent, underline: {} } },
      },
      paragraphStyles: [heading(1, 2, true), heading(2, 1.5, true), heading(3, 1.2, true), heading(4, 1, false), heading(5, 1, false), heading(6, 1, false)],
    },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: [0, 1, 2, 3, 4, 5].map((l) => ({
            level: l, format: LevelFormat.BULLET, text: ["•", "◦", "▪", "•", "◦", "▪"][l], alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 360 + 360 * l, hanging: 260 } } },
          })),
        },
        ...numbering,
      ],
    },
    sections: [{
      properties: {
        titlePage: !st.firstPage,
        page: {
          size: { width: Math.round((st.landscape ? ph : pw) * MM), height: Math.round((st.landscape ? pw : ph) * MM), orientation: st.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: { top: Math.round(margin), bottom: Math.round(margin), left: Math.round(margin), right: Math.round(margin), header: Math.round(margin / 2.2), footer: Math.round(margin / 2.2) },
        },
      },
      headers, footers,
      children,
    }],
  });
  return Packer.toBlob(doc);
}
