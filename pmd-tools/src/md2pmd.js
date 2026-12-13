"use strict";
// Converts ordinary Markdown (CommonMark + GitHub extensions + YAML front
// matter) to a valid PMD 0.1 file, with fonts and images embedded.

const { fromMarkdown } = require("mdast-util-from-markdown");
const { gfm } = require("micromark-extension-gfm");
const { gfmFromMarkdown } = require("mdast-util-gfm");
const { frontmatter } = require("micromark-extension-frontmatter");
const { frontmatterFromMarkdown } = require("mdast-util-frontmatter");
const YAML = require("yaml");

const Fonts = require("./fontplan");
const FONTS = Fonts.FONTS;

const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml" };

/** A guess at the language of a text: "da", "en" or "" when unsure. PDF/UA needs one. */
function detectLang(text) {
  const words = (text.toLowerCase().match(/[a-zæøå]+/g) || []).slice(0, 4000);
  if (!words.length) return "";
  const DA = new Set(["og", "i", "at", "det", "en", "den", "til", "er", "som", "på", "de", "med", "han", "af", "for", "ikke", "der", "var", "mig", "sig", "men", "et", "har", "om", "vi", "min", "havde", "ham", "hun", "nu", "over", "da", "fra", "du", "ud", "sin", "dem", "os", "op", "man", "hans", "hvor", "eller", "hvad", "skal", "selv", "her", "alle", "vil", "blev", "kunne", "ind", "når", "være", "dog", "noget", "ville", "jo", "deres", "efter", "ned", "skulle", "denne", "end", "dette", "mit", "også", "under", "have", "dig", "anden", "hende", "mine", "alt", "meget", "sit", "sine", "vor", "mod", "disse", "hvis", "din", "nogle", "hos", "blive", "mange", "ad", "bliver", "hendes", "været", "thi", "jer", "sådan"]);
  const EN = new Set(["the", "and", "of", "to", "a", "in", "is", "it", "you", "that", "he", "was", "for", "on", "are", "with", "as", "his", "they", "be", "at", "one", "have", "this", "from", "or", "had", "by", "not", "but", "what", "some", "we", "can", "out", "other", "were", "all", "there", "when", "up", "use", "your", "how", "said", "an", "each", "she", "which", "do", "their", "if", "will", "way", "about", "many", "then", "them", "would", "these", "so", "has", "more", "her", "two", "like", "him", "see", "could", "no", "than", "been", "who", "its", "now", "my", "over", "did", "only"]);
  let da = 0, en = 0;
  for (const w of words) { if (DA.has(w)) da++; if (EN.has(w)) en++; }
  if (/[æøå]/.test(text)) da += 3;
  if (da === 0 && en === 0) return "";
  return da >= en ? "da" : "en";
}

/** GitHub's heading slug. */
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/** A valid PMD id / asset id from any text. */
function pmdId(text, fallback) {
  let id = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "");
  return id || fallback;
}

function plain(node) {
  if (!node) return "";
  if (node.value !== undefined && node.type !== "html") return node.value;
  if (node.children) return node.children.map(plain).join("");
  return "";
}

// Works in Node and in browsers.
function toBase64(bytes) {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromBase64(b64) {
  if (typeof Buffer !== "undefined") return Buffer.from(b64, "base64");
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
const utf8 = (bytes) => new TextDecoder().decode(bytes);
const encodeUtf8 = (text) => new TextEncoder().encode(text);

function base64Lines(buf) {
  const b = toBase64(buf);
  const out = [];
  for (let i = 0; i < b.length; i += 76) out.push(b.slice(i, i + 76));
  return out;
}

/**
 * @param {string} markdown
 * @param {object} opts
 *   readFile(path) -> Buffer|null  (for local images; relative to the input)
 *   fetchUrl(url)  -> Promise<Buffer|null> (for remote images; optional)
 *   fontsDir       directory holding the font files, or fontData {file: Buffer}
 *   loadFont(file) -> Buffer
 *   tasks: "fields" | "text"
 *   lang: default language
 *   validate(text) -> {valid, problems}  (optional; used to pick fonts)
 */
async function md2pmd(markdown, opts = {}) {
  const warnings = [];
  const warn = (msg, node) =>
    warnings.push((node && node.position ? "linje " + node.position.start.line + ": " : "") + msg);

  const tree = fromMarkdown(markdown.replace(/\r\n?/g, "\n"), {
    extensions: [gfm(), frontmatter(["yaml"])],
    mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown(["yaml"])],
  });

  // ---- Meta -----------------------------------------------------------------
  const meta = [];
  let fm = {};
  const yamlNode = tree.children.find((n) => n.type === "yaml");
  if (yamlNode) {
    try { fm = YAML.parse(yamlNode.value) || {}; } catch (e) { warn("front matter kunne ikke læses: " + e.message, yamlNode); }
  }
  const one = (v) => (v === undefined || v === null ? "" : String(v).replace(/\s+/g, " ").trim());
  let title = one(fm.title);
  if (!title) {
    const h1 = tree.children.find((n) => n.type === "heading" && n.depth === 1);
    if (h1) title = plain(h1).replace(/\s+/g, " ").trim();
  }
  if (title) meta.push(["title", title]);
  for (const a of [].concat(fm.author || fm.authors || [])) if (one(a.name || a)) meta.push(["author", one(a.name || a)]);
  if (fm.date) {
    let d = fm.date instanceof Date ? fm.date.toISOString().slice(0, 10) : one(fm.date);
    if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2}))?$/.test(d)) meta.push(["date", d.replace(" ", "T")]);
    else if (/^\d{4}-\d{2}-\d{2}/.test(d)) meta.push(["date", d.slice(0, 10)]);
    else warn("datoen '" + d + "' er ikke på formen ÅÅÅÅ-MM-DD og er udeladt");
  }
  let lang = one(fm.lang || fm.language || opts.lang);
  if (!lang) lang = detectLang(markdown) || opts.defaultLang || "da";
  if (lang && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang)) meta.push(["lang", lang]);
  if (one(fm.subject || fm.description)) meta.push(["subject", one(fm.subject || fm.description)]);
  for (const k of [].concat(fm.keywords || fm.tags || [])) if (one(k)) meta.push(["keyword", one(k)]);

  // ---- Ids for headings that links point to ----------------------------------
  const slugCount = new Map();
  const headingSlug = new Map(); // node -> github slug
  const slugToNode = new Map();
  (function walk(n) {
    if (n.type === "heading") {
      const base = slugify(plain(n));
      const c = slugCount.get(base) || 0;
      slugCount.set(base, c + 1);
      const s = c ? base + "-" + c : base;
      headingSlug.set(n, s);
      slugToNode.set(s, n);
    }
    (n.children || []).forEach(walk);
  })(tree);
  const usedIds = new Set();
  const headingId = new Map(); // node -> pmd id
  const idFor = (base) => {
    let id = pmdId(base, "x"), k = 2;
    if (!/^[a-z]/.test(id)) id = "h-" + id;
    while (usedIds.has(id)) id = pmdId(base, "x") + "-" + k++;
    usedIds.add(id);
    return id;
  };
  const anchor = (slug) => {
    const node = slugToNode.get(slug);
    if (!node) return null;
    if (!headingId.has(node)) headingId.set(node, idFor(slug));
    return headingId.get(node);
  };

  // ---- Definitions (reference links and images) -------------------------------
  const defs = new Map();
  (function walk(n) {
    if (n.type === "definition") defs.set(n.identifier, n);
    (n.children || []).forEach(walk);
  })(tree);

  // ---- Footnotes -----------------------------------------------------------------
  const footDefs = new Map();
  for (const n of tree.children) if (n.type === "footnoteDefinition") footDefs.set(n.identifier, n);
  const footOrder = [];
  const footNumber = (id) => {
    let i = footOrder.indexOf(id);
    if (i < 0) { footOrder.push(id); i = footOrder.length - 1; }
    return i + 1;
  };

  // ---- Assets --------------------------------------------------------------------
  const assets = []; // {id, type, encoding, lines}
  const assetBySrc = new Map();
  async function imageAsset(url, node) {
    if (assetBySrc.has(url)) return assetBySrc.get(url);
    const clean = url.split(/[?#]/)[0];
    const ext = (clean.split(".").pop() || "").toLowerCase();
    let type = IMAGE_TYPES[ext];
    let data = null;
    if (/^data:/.test(url)) {
      const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
      if (m) { type = m[1]; data = m[2] ? fromBase64(m[3]) : encodeUtf8(decodeURIComponent(m[3])); }
    } else if (/^https?:\/\//i.test(url)) {
      if (opts.fetchUrl) {
        try { data = await opts.fetchUrl(url); } catch (e) { data = null; }
      }
      if (!data) { warn("billedet " + url + " kunne ikke hentes (PMD kræver indlejrede billeder)", node); return null; }
    } else {
      data = opts.readFile ? opts.readFile(decodeURI(clean)) : null;
      if (!data) { warn("billedet " + url + " findes ikke", node); return null; }
    }
    if (!type || !Object.values(IMAGE_TYPES).includes(type)) {
      warn("billedet " + url + " er hverken PNG, JPEG eller SVG og er udeladt", node);
      return null;
    }
    const base = pmdId(clean.split("/").pop().replace(/\.[^.]+$/, ""), "image");
    let id = base, k = 2;
    while (assets.some((a) => a.id === id)) id = base + "-" + k++;
    if (type === "image/svg+xml") {
      const text = utf8(data);
      if (text.split("\n").some((l) => l.startsWith("%PMD:"))) {
        assets.push({ id, type, encoding: "base64", lines: base64Lines(data) });
      } else {
        assets.push({ id, type, encoding: "utf8", lines: text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n") });
      }
    } else {
      assets.push({ id, type, encoding: "base64", lines: base64Lines(data) });
    }
    assetBySrc.set(url, id);
    return id;
  }

  // ---- Form fields from task lists --------------------------------------------------
  const form = [];
  let taskCount = 0;

  // ---- Escaping ----------------------------------------------------------------------
  function escText(text, ctx) {
    let t = text.replace(/[\\`*[\]]/g, "\\$&");
    // A colon that could start an inline directive (":name[" or ":name{").
    t = t.replace(/(^|[^\p{L}\p{N}:\\])(:)(?=[a-z])/gu, "$1\\:");
    if (ctx.heading) t = t.replace(/[{}]/g, "\\$&");
    if (ctx.table) t = t.replace(/\|/g, "\\|");
    if (ctx.table) t = t.replace(/^([<^])$/, "\\$1");
    return t;
  }
  /** Makes sure no line of a paragraph starts something else. */
  function escLineStarts(text) {
    return text
      .split("\n")
      .map((l) => {
        l = l.replace(/^[ \t]+/, "");
        if (/^(#{1,6} |>|[-+] |\||`{3,}|---\s*$|:{2,}|%PMD:)/.test(l)) return "\\" + l;
        if (/^-$/.test(l)) return "\\" + l;
        const m = /^(\d{1,9})([.)] )/.exec(l);
        if (m) return m[1] + "\\" + l.slice(m[1].length);
        return l;
      })
      .join("\n");
  }

  function codeSpan(value) {
    const v = value.replace(/\n/g, " ");
    let n = 1;
    for (const m of v.matchAll(/`+/g)) if (m[0].length >= n) n = m[0].length + 1;
    const ticks = "`".repeat(n);
    const pad = v.startsWith("`") || v.endsWith("`") ? " " : "";
    return ticks + pad + v + pad + ticks;
  }

  function target(url, node) {
    if (!url) return null;
    if (url.startsWith("#")) {
      const id = anchor(decodeURIComponent(url.slice(1)));
      if (id) return "#" + id;
      warn("linket " + url + " peger ikke på en overskrift i dokumentet og er fjernet", node);
      return null;
    }
    if (/^\s*(javascript|vbscript|data|file):/i.test(url)) {
      warn("linket " + url.slice(0, 40) + " er fjernet af sikkerhedshensyn", node);
      return null;
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
      warn("det relative link " + url + " er fjernet (PMD kræver absolutte links)", node);
      return null;
    }
    let t = url.replace(/\s/g, "%20");
    let depth = 0, balanced = true;
    for (const c of t) { if (c === "(") depth++; else if (c === ")") { depth--; if (depth < 0) balanced = false; } }
    if (!balanced || depth !== 0) t = t.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
    return t;
  }

  // ---- Inline --------------------------------------------------------------------------
  async function inl(nodes, ctx) {
    let out = "";
    for (const n of nodes || []) out += await inline(n, ctx);
    return out;
  }
  async function wrap(mark, nodes, ctx) {
    const inner = await inl(nodes, ctx);
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
    if (!m[2]) return inner;
    return m[1] + mark + m[2] + mark + m[3];
  }
  async function inline(n, ctx) {
    switch (n.type) {
      case "text": return escText(n.value, ctx);
      case "emphasis": return wrap("*", n.children, ctx);
      case "strong": return wrap("**", n.children, ctx);
      case "delete": warn("gennemstregning findes ikke i PMD 0.1; teksten er beholdt", n); return inl(n.children, ctx);
      case "inlineCode": return codeSpan(n.value);
      case "inlineMath": return codeSpan(n.value);
      case "break": return ctx.table ? " " : "\\\n";
      case "html": {
        if (/^<br\s*\/?>$/i.test(n.value.trim())) return ctx.table ? " " : "\\\n";
        if (!/^<\/?[a-z]/i.test(n.value.trim()) && !/^<!--/.test(n.value.trim())) return escText(n.value, ctx);
        warn("HTML (" + n.value.trim().slice(0, 30) + ") er fjernet", n);
        return "";
      }
      case "link":
      case "linkReference": {
        const def = n.type === "linkReference" ? defs.get(n.identifier) : null;
        const url = n.type === "link" ? n.url : def && def.url;
        const text = await inl(n.children, { ...ctx, link: true });
        if (ctx.link) return text;
        const t = target(url, n);
        if (!t) return text;
        return "[" + (text || escText(url, ctx)) + "](" + t + ")";
      }
      case "image":
      case "imageReference": {
        const def = n.type === "imageReference" ? defs.get(n.identifier) : null;
        const url = n.type === "image" ? n.url : def && def.url;
        const id = url ? await imageAsset(url, n) : null;
        if (!id) return escText(n.alt || "", ctx);
        return "![" + escText(n.alt || "", { ...ctx }) + "](asset:" + id + ")";
      }
      case "footnoteReference": {
        if (!footDefs.has(n.identifier)) return escText("[^" + n.label + "]", ctx);
        const num = footNumber(n.identifier);
        if (ctx.link) return "[" + num + "]";
        return "[\\[" + num + "\\]](#fn-" + num + ")";
      }
      default:
        if (n.children) return inl(n.children, ctx);
        if (n.value) return escText(n.value, ctx);
        return "";
    }
  }

  // ---- Blocks --------------------------------------------------------------------------
  function indent(text, first, rest) {
    return text
      .split("\n")
      .map((l, i) => (i === 0 ? first + l : l === "" ? "" : rest + l))
      .join("\n");
  }

  async function blocks(nodes, ctx) {
    const parts = [];
    for (const n of nodes) {
      const b = await block(n, ctx);
      if (b !== null && b !== "") parts.push(b);
    }
    return parts.join("\n\n");
  }

  async function block(n, ctx) {
    switch (n.type) {
      case "yaml":
      case "definition":
      case "footnoteDefinition":
        return null;
      case "heading": {
        let text = (await inl(n.children, { heading: true })).replace(/\\\n|\n/g, " ").trim();
        if (!text) return null;
        const id = headingId.get(n);
        return "#".repeat(n.depth) + " " + text + (id ? " {#" + id + "}" : "");
      }
      case "paragraph": {
        // A paragraph that is only a task marker belongs to its list item.
        const text = (await inl(n.children, {})).trim();
        if (!text) return null;
        return escLineStarts(text);
      }
      case "thematicBreak":
        return "---";
      case "code": {
        if (!n.value.trim()) return null; // an empty code block has nothing to read
        let n2 = 3;
        for (const m of (n.value.match(/^`{3,}/gm) || [])) if (m.length >= n2) n2 = m.length + 1;
        const fence = "`".repeat(n2);
        let lines = n.value.split("\n");
        if (lines.some((l) => l.startsWith("%PMD:"))) {
          // PMD 0.1 cannot hold this line in a code block: every line that starts
          // with %PMD: is a section marker, and an escape would show in the code.
          warn("en kodeblok har en linje, der starter med %PMD: — PMD 0.1 kan ikke rumme den, så der er indsat et usynligt tegn (U+2060) foran", n);
          lines = lines.map((l) => (l.startsWith("%PMD:") ? "⁠" + l : l));
        }
        const info = (n.lang || "") + (n.meta ? " " + n.meta : "");
        return fence + info.replace(/`/g, "") + "\n" + lines.join("\n") + "\n" + fence;
      }
      case "math":
        return "```math\n" + n.value + "\n```";
      case "blockquote": {
        const inner = await blocks(n.children, ctx);
        return inner.split("\n").map((l) => (l ? "> " + l : ">")).join("\n");
      }
      case "list": {
        const items = [];
        let num = n.start ?? 1;
        for (const item of n.children) {
          const marker = n.ordered ? num++ + ". " : "- ";
          let children = item.children;
          let prefix = "";
          if (item.checked === true || item.checked === false) {
            if (opts.tasks === "text") {
              prefix = item.checked ? "\\[x\\] " : "\\[ \\] ";
            } else {
              taskCount++;
              const name = "task-" + taskCount;
              form.push([name, item.checked ? "yes" : "no"]);
              prefix = ":check{name=" + name + "} ";
            }
          }
          let body = await blocks(children, { ...ctx, list: true });
          if (prefix) body = prefix + body;
          if (!body) body = " ";
          const pad = " ".repeat(marker.length);
          // Tight list items: PMD separates blocks with blank lines either way.
          items.push(indent(body, marker, pad));
        }
        return items.join("\n");
      }
      case "table": {
        const align = (n.align || []).map((a) => (a === "right" ? "--:" : a === "center" ? ":-:" : ":--"));
        const rows = [];
        for (const row of n.children) {
          const cells = [];
          for (const cell of row.children) cells.push((await inl(cell.children, { table: true })).trim());
          while (cells.length < align.length) cells.push("");
          rows.push("| " + cells.slice(0, align.length).join(" | ") + " |");
        }
        rows.splice(1, 0, "|" + align.join("|") + "|");
        return rows.join("\n");
      }
      case "html": {
        const v = n.value.trim();
        if (/^<!--[\s\S]*-->$/.test(v)) return null;
        if (/^<(div|p)[^>]*class="?page-?break/i.test(v) || /page-break-before|break-before:\s*page/i.test(v))
          return ":: page-break";
        warn("HTML-blok er fjernet: " + v.slice(0, 40).replace(/\n/g, " "), n);
        return null;
      }
      default:
        if (n.children) return blocks(n.children, ctx);
        return null;
    }
  }

  let body = await blocks(tree.children, {});

  // Footnotes, in the order they are referred to.
  if (footOrder.length) {
    const notes = [];
    for (let i = 0; i < footOrder.length; i++) {
      const inner = await blocks(footDefs.get(footOrder[i]).children, {});
      notes.push("::: footnote {#fn-" + (i + 1) + "}\n" + (i + 1) + "\\. " + inner + "\n:::");
    }
    body += "\n\n---\n\n" + notes.join("\n\n");
  }
  for (const [id, def] of footDefs) if (!footOrder.includes(id)) warn("fodnoten [^" + def.label + "] bruges ikke og er udeladt");

  // A body that starts with a heading whose text is the title gets the class "title".
  body = body.replace(/\n{3,}/g, "\n\n").trim();
  if (!body.trim()) body = "# " + escText(title || opts.fallbackTitle || "Dokument", { heading: true });

  // ---- Style and fonts -------------------------------------------------------------
  const usesMono = /(^|\n)(\s|>)*```|`/.test(body);
  const want = new Set(["serif-400-normal", "serif-700-normal"]);
  if (/(^|[^\\*])\*(?!\*)/.test(body)) want.add("serif-400-italic");
  if (usesMono) want.add("mono-400-normal");

  function style(faces) {
    const lines = [
      "/* Fonts: Noto Serif and Noto Sans Mono, Latin subsets.",
      "   Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic).",
      "   Licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org */",
    ];
    for (const key of Object.keys(FONTS)) {
      if (!faces.has(key)) continue;
      const f = FONTS[key];
      lines.push('@font-face { font-family: "' + f.family + '"; src: url(asset:' + key + "); font-weight: " + f.weight + "; font-style: " + f.style + "; }");
    }
    if (need.symbols) lines.push(...Fonts.symbolRules());
    lines.push(
      "",
      "@page { size: A4; margin: 22mm 24mm; @bottom-center { content: counter(page) \" / \" counter(pages); font-size: 8.5pt; color: #777; } }",
      'body { font-family: "Noto Serif"; font-size: 10.5pt; line-height: 1.45; }',
      "h1 { font-size: 22pt; margin-top: 0; }",
      "h2 { font-size: 15pt; }",
      "h3 { font-size: 12pt; }",
      'pre, code { font-family: "Noto Sans Mono"; font-size: 0.88em; font-style: normal; }',
      "pre { background-color: #f4f4f1; padding: 6pt 8pt; line-height: 1.3; }",
      "blockquote { color: #444; border-inline-start: 1.5pt solid #bbb; padding-inline-start: 8pt; margin-inline-start: 0; }",
      "th, td { padding: 3pt 6pt; border-bottom: 0.5pt solid #ccc; }",
      "th { border-bottom: 0.8pt solid #333; }",
      "a { color: #1a4f8b; }",
      "hr { border-top: 0.5pt solid #999; }",
      "footnote { font-size: 9pt; margin-top: 0.3em; margin-bottom: 0.3em; }"
    );
    let css = !usesMono ? lines.filter((l) => !/Noto Sans Mono"; font-size/.test(l)).concat(['pre, code { font-family: "Noto Serif"; }']).join("\n") : lines.join("\n");
    return Fonts.withFallback(css);
  }

  // Which cut of the fonts the text needs (Greek, Cyrillic, symbols).
  const need = Fonts.needs(body + "\n" + meta.map(([, v]) => v).join("\n"));
  if (need.none.length) warn("disse tegn findes ikke i de indbyggede skrifter og vil give en fejl: " + need.none.join(" "));

  function build(faces) {
    const out = ["%PMD-0.1", "%PMD:meta"];
    for (const [k, v] of meta) out.push(k + ": " + v);
    if (!meta.some(([k]) => k === "title")) out.push("title: " + (opts.fallbackTitle || "Dokument"));
    out.push("%PMD:body", ...body.split("\n"));
    out.push("%PMD:style", ...style(faces).split("\n"));
    for (const a of assets) out.push("%PMD:asset " + a.id + " " + a.type + " " + a.encoding, ...a.lines);
    for (const key of Object.keys(FONTS)) {
      if (!faces.has(key)) continue;
      out.push("%PMD:asset " + key + " font/ttf base64", ...base64Lines(opts.loadFont(Fonts.fileOf(key, need.lgc))));
    }
    if (need.symbols) out.push("%PMD:asset " + Fonts.SYMBOLS.id + " font/ttf base64", ...base64Lines(opts.loadFont(Fonts.SYMBOLS.file + ".ttf")));
    if (form.length) {
      out.push("%PMD:form");
      for (const [k, v] of form) out.push(k + ": " + v);
    }
    out.push("%PMD:end");
    return out.join("\n") + "\n";
  }

  // Add faces until the layout needs no more (the checker names the missing one).
  let text = build(want);
  let report = null;
  if (opts.validate) {
    for (let i = 0; i < 6; i++) {
      report = opts.validate(text);
      const missing = (report.problems || []).find((p) => p.code === "no-font");
      if (!missing) break;
      const weight = /weight (\d+)/.exec(missing.message);
      const w = weight && Number(weight[1]) >= 600 ? 700 : 400;
      const st = /italic/.test(missing.message) ? "italic" : "normal";
      const fam = /Noto Sans Mono/.test(missing.message) ? "mono" : /Noto Sans/.test(missing.message) ? "sans" : "serif";
      const key = fam + "-" + w + "-" + (fam === "mono" ? "normal" : st);
      if (want.has(key) || !FONTS[key]) break;
      want.add(key);
      text = build(want);
    }
  }
  return { text, warnings, report };
}

module.exports = { md2pmd, FONTS, detectLang };
