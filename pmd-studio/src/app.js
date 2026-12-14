// PMD Studio — a browser editor for Portable Markdown files.
// Everything runs locally: the reference implementation (pmd-rs) as
// WebAssembly lays the pages out, and files are opened and saved on the
// user's own disk.

import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, highlightSpecialChars } from "@codemirror/view";
import { EditorState, Compartment, Prec } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { css } from "@codemirror/lang-css";
import { syntaxHighlighting, defaultHighlightStyle, foldGutter } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { setDiagnostics, lintGutter } from "@codemirror/lint";
import { macLight, macDark } from "./editor-theme.js";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import * as Y from "yjs";
import { Live, parseLink, newKeys, links as liveLinks, randomName, randomColor } from "./live.js";

import { toDocx, svgToPng } from "./docx-export.js";
import { finishPdf, readPdfForm } from "../../pmd-tools/src/pdf-finish.js";
import "./pmd-core.js";
import "./pmd-viewer.js";
const container = require("../../pmd-tools/src/container");
const { md2pmd, detectLang } = require("../../pmd-tools/src/md2pmd");
const Fonts = require("../../pmd-tools/src/fontplan");
const FONTS = Fonts.FONTS;
const { Hyphenator, hyphenateFile, SHY } = require("../../pmd-tools/src/hyphenate");
const { collect } = require("../../pmd-tools/src/collect");
const Look = require("./appearance");
const PE = require("./page-edit");
const TB = require("./table-ops");
const { blocks } = require("./blocks");
const { templates } = require("./templates");
const TOC = require("./toc");
const Problems = require("./problems");
const A11y = require("./a11y");
const { fieldsOf } = require("../../pmd-tools/src/collect");

const PMD = globalThis.PMD;
const PMDViewer = globalThis.PMDViewer;
const A = globalThis.__PMD_ASSETS;

// ---------------------------------------------------------------- utilities
const $ = (sel) => document.querySelector(sel);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
};
async function gunzipBase64(b64) {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
const debounce = (fn, ms) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};
const darkQuery = matchMedia("(prefers-color-scheme: dark)");

// ---------------------------------------------------------------- state
const S = {
  version: "0.1",
  meta: [],
  body: "",
  style: "",
  assets: [], // {id, type, encoding, args, lines}
  layout: null, // lines, dropped on the first edit
  form: [], // [name, value]
  comments: null,
  signature: null,
  extra: [], // unknown sections, kept as they are
  hyphenate: false,
  name: "Uden titel.pmd",
  handle: null,
  dirty: false,
};

let pmdCheck, pmdView, pmdThumb, view, hyph, fontBytes = {};

// ---------------------------------------------------------------- model
function load(text, name) {
  const doc = container.parse(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
  S.signatureWarned = false;
  S.version = doc.version;
  S.meta = []; S.body = ""; S.style = ""; S.assets = []; S.layout = null;
  S.form = []; S.comments = null; S.signature = null; S.extra = [];
  for (const sec of doc.sections) {
    switch (sec.name) {
      case "meta": S.meta = container.entries(sec); break;
      case "body": S.body = sec.lines.join("\n"); break;
      case "style": S.style = sec.lines.join("\n"); break;
      case "asset": S.assets.push({ id: sec.args[0], type: sec.args[1], encoding: sec.args[2], lines: sec.lines }); break;
      case "layout": S.layout = sec.lines; break;
      case "form": S.form = container.entries(sec); break;
      case "comments": S.comments = sec.lines; break;
      case "signature": S.signature = { args: sec.args, lines: sec.lines }; break;
      case "end": break;
      default: S.extra.push(sec);
    }
  }
  // Soft hyphens are added when the file is written, so the editor shows clean words.
  S.hyphenate = S.body.includes(SHY);
  if (S.hyphenate) S.body = S.body.replaceAll(SHY, "");
  S.body = TOC.collapse(S.body);
  S.name = name || S.name;
  S.dirty = false;
}

function assemble({ hyphenate = S.hyphenate } = {}) {
  const out = ["%PMD-" + S.version, "%PMD:meta"];
  for (const [k, v] of S.meta) if (k && v) out.push(k + ": " + v);
  if (!S.meta.some(([k, v]) => k && v)) out.push("title: " + S.name.replace(/\.pmd$/i, ""));
  const toc = TOC.expand(S.body);
  S.tocMap = toc;
  out.push("%PMD:body", ...toc.body.split("\n"));
  let style = S.style;
  const look = Look.parse(style);
  if (look) style = Look.apply(style, look, S.meta);
  if (toc.at >= 0 && !style.includes("indholdsfortegnelse ")) style = style.replace(/\s*$/, "\n") + TOC.CSS.join("\n");
  if (style.trim()) out.push("%PMD:style", ...style.replace(/\n+$/, "").split("\n"));
  for (const a of S.assets) out.push(`%PMD:asset ${a.id} ${a.type} ${a.encoding}`, ...a.lines);
  if (S.layout) out.push("%PMD:layout", ...S.layout);
  if (S.form.length) { out.push("%PMD:form"); for (const [k, v] of S.form) out.push(k + ": " + v); }
  if (S.comments) out.push("%PMD:comments", ...S.comments);
  if (S.signature) out.push("%PMD:" + ["signature", ...S.signature.args].join(" "), ...S.signature.lines);
  for (const x of S.extra) out.push("%PMD:" + [x.name, ...x.args].join(" "), ...x.lines);
  out.push("%PMD:end");
  let text = out.join("\n") + "\n";
  if (hyphenate) {
    try { text = hyphenateFile(text, hyph).text; } catch (e) { console.warn(e); }
  }
  return text;
}

/** The line number (1-based) in the assembled file where the body starts. */
function bodyStartLine() {
  const n = Math.max(1, S.meta.filter(([k, v]) => k && v).length);
  return 1 + 1 + n + 1 + 1; // header, meta marker, entries, body marker, first body line
}

function metaGet(k) { const e = S.meta.find((m) => m[0] === k); return e ? e[1] : ""; }
function metaSet(k, v) {
  const i = S.meta.findIndex((m) => m[0] === k);
  if (i >= 0) { if (v) S.meta[i][1] = v; else S.meta.splice(i, 1); }
  else if (v) S.meta.push([k, v]);
}

// ---------------------------------------------------------------- fonts
// Built-in faces come in a small Latin cut and a larger cut with Greek and
// Cyrillic; symbols come from a DejaVu Sans subset (see pmd-tools/src/fontplan.js).
function hasAsset(id) { return S.assets.some((a) => a.id === id); }
const b64Lines = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin), lines = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines;
};
/** Whether the document's built-in faces are the large cut. */
function usesLGC() {
  const a = S.assets.find((x) => FONTS[x.id]);
  return !!a && a.lines.join("").length * 0.75 > 120000;
}
function textForFonts() {
  return S.body + "\n" + S.meta.map(([, v]) => v).join("\n") + "\n" + S.form.map(([, v]) => v).join("\n");
}
/** Moves every built-in face to the cut the text needs. */
function setCut(lgc) {
  for (const a of S.assets) if (FONTS[a.id]) a.lines = b64Lines(fontBytes[Fonts.fileOf(a.id, lgc)]);
}
function addFont(key) {
  const f = FONTS[key];
  if (!f) return false;
  const rule = `@font-face { font-family: "${f.family}"; src: url(asset:${key}); font-weight: ${f.weight}; font-style: ${f.style}; }`;
  if (hasAsset(key)) {
    // The file is there but the style lost its @font-face rule: put it back.
    if (S.style.includes(`url(asset:${key})`)) return false;
    S.style = rule + "\n" + S.style;
    return true;
  }
  S.assets.push({ id: key, type: "font/ttf", encoding: "base64", lines: b64Lines(fontBytes[Fonts.fileOf(key, usesLGC())]) });
  S.style = rule + "\n" + S.style;
  return true;
}
function addSymbols() {
  if (hasAsset(Fonts.SYMBOLS.id)) return false;
  S.assets.push({ id: Fonts.SYMBOLS.id, type: "font/ttf", encoding: "base64", lines: b64Lines(fontBytes[Fonts.SYMBOLS.file + ".ttf"]) });
  S.style = Fonts.symbolRules().join("\n") + "\n" + Fonts.withFallback(S.style);
  return true;
}
/** Removes built-in faces whose family no rule uses any more, and the cuts the text no longer needs. */
function pruneFonts() {
  const rules = S.style.split("\n").filter((l) => !/^@font-face/.test(l)).join("\n");
  const managed = Look.parse(S.style);
  const used = (fam) => rules.includes('"' + fam + '"') || (managed && Look.css(managed, S.meta).includes('"' + fam + '"'));
  const drop = new Set(Object.keys(FONTS).filter((k) => !used(FONTS[k].family)));
  const need = Fonts.needs(textForFonts());
  if (!need.symbols) drop.add(Fonts.SYMBOLS.id);
  if (usesLGC() && !need.lgc) setCut(false);
  if (!drop.size || !S.assets.some((a) => drop.has(a.id))) return;
  S.assets = S.assets.filter((a) => !drop.has(a.id));
  S.style = S.style.split("\n").filter((l) => {
    const m = /^@font-face \{.*url\(asset:([a-z0-9-]+)\)/.exec(l);
    return !(m && drop.has(m[1]));
  }).join("\n");
}
/** Adds the built-in faces and cuts a layout asks for. Returns what was added. */
function fixFonts() {
  const added = [];
  for (let i = 0; i < 14; i++) {
    const info = pmdCheck.open(assemble({ hyphenate: false }));
    const p = (info.problems || []).find((x) => x.code === "no-font" || x.code === "missing-glyph");
    if (!p) break;
    if (p.code === "missing-glyph") {
      const cp = Fonts.missingChar(p.message);
      const n = cp === null ? null : Fonts.need(cp);
      if (n === "lgc" && hasAsset("serif-400-normal") + hasAsset("sans-400-normal") + hasAsset("mono-400-normal") && !usesLGC()) {
        setCut(true); added.push("græske og kyrilliske bogstaver"); continue;
      }
      if (n === "symbols" && addSymbols()) { added.push("symboler (DejaVu Sans)"); continue; }
      break;
    }
    if (/no `font-family` is set/.test(p.message)) {
      S.style = (S.style ? S.style + "\n" : "") + 'body { font-family: "Noto Serif", "DejaVu Sans"; }\npre, code { font-family: "Noto Sans Mono", "DejaVu Sans"; }';
      addFont("serif-400-normal"); addFont("serif-700-normal");
      added.push("Noto Serif");
      continue;
    }
    const fam = /Noto Sans Mono/.test(p.message) ? "mono" : /Noto Sans/.test(p.message) ? "sans" : /Noto Serif/.test(p.message) ? "serif" : null;
    if (!fam) break;
    const w = (/weight (\d+)/.exec(p.message) || [0, 400])[1] >= 600 ? 700 : 400;
    const st = fam !== "mono" && /italic/.test(p.message) ? "italic" : "normal";
    const key = `${fam}-${w}-${st}`;
    if (!addFont(key)) break;
    added.push(FONTS[key].family + (w === 700 ? " fed" : "") + (st === "italic" ? " kursiv" : ""));
  }
  return added;
}

// ---------------------------------------------------------------- editors
const themeC = new Compartment();
const collabC = new Compartment(), roBody = new Compartment(), roStyle = new Compartment();
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t === "dark" || (t !== "light" && darkQuery.matches);
};
const theme = () => (isDark() ? macDark : macLight);
// Soft hyphens (U+00AD) are left out of the special characters, so they stay
// invisible instead of showing as red dots.
const SPECIAL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff\ufff9-\ufffc]/g;
const baseExt = () => [
  lineNumbers(), foldGutter(), history(), drawSelection(), highlightActiveLine(),
  highlightSelectionMatches(), highlightSpecialChars({ specialChars: SPECIAL }), lintGutter(),
  EditorView.lineWrapping,
  keymap.of([
    { key: "Mod-s", preventDefault: true, run: () => (save(), true) },
    { key: "Mod-Shift-s", preventDefault: true, run: () => (save(true), true) },
    { key: "Mod-o", preventDefault: true, run: () => (openFile(), true) },
    ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab,
  ]),
  themeC.of(theme()),
];

let bodyEd, styleEd, sourceEd;
function makeEditors() {
  bodyEd = new EditorView({
    parent: $("#ed-body"),
    state: EditorState.create({
      doc: S.body,
      extensions: [baseExt(), markdown(), collabC.of([]), roBody.of([]), EditorView.contentAttributes.of({ "aria-label": "Tekst (Markdown)" }), EditorView.updateListener.of((u) => {
        if (u.docChanged) { S.body = u.state.doc.toString(); changed(); }
        if (u.docChanged && u.transactions.some((t) => t.isUserEvent("input") || t.isUserEvent("delete") || t.isUserEvent("paste") || t.isUserEvent("move"))) liveTyping();
        if (u.docChanged || u.selectionSet || u.focusChanged) showContext();
      })],
    }),
  });
  styleEd = new EditorView({
    parent: $("#ed-style"),
    state: EditorState.create({
      doc: S.style,
      extensions: [baseExt(), css(), roStyle.of([]), EditorView.contentAttributes.of({ "aria-label": "Stil (CSS)" }), EditorView.updateListener.of((u) => {
        if (u.docChanged) { S.style = u.state.doc.toString(); changed(); }
      })],
    }),
  });
  sourceEd = new EditorView({
    parent: $("#ed-source"),
    state: EditorState.create({ doc: "", extensions: [baseExt(), EditorState.readOnly.of(true), EditorView.contentAttributes.of({ "aria-label": "Hele filen (skrivebeskyttet)" })] }),
  });
  const retheme = () => { for (const ed of [bodyEd, styleEd, sourceEd]) ed.dispatch({ effects: themeC.reconfigure(theme()) }); };
  darkQuery.addEventListener("change", retheme);
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
function setEditor(ed, text) {
  const cur = ed.state.doc.toString();
  if (cur === text) return;
  // Only the part that changed: keeps the cursor, the undo steps and, when
  // editing live, what the others write elsewhere.
  let a = 0;
  while (a < cur.length && a < text.length && cur[a] === text[a]) a++;
  let b = 0;
  while (b < cur.length - a && b < text.length - a && cur[cur.length - 1 - b] === text[text.length - 1 - b]) b++;
  ed.dispatch({ changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) } });
}
function syncEditors() {
  quiet = true;
  setEditor(bodyEd, S.body);
  setEditor(styleEd, S.style);
  quiet = false;
}
let quiet = false;

// ---------------------------------------------------------------- help where the cursor is
// One line under the text: what the cursor stands in, the buttons that fit
// it, and an ⓘ with a short explanation.
const CTX_TIPS = {
  table: "Cellerne skilles med |. Linjen med --- under første række styrer justeringen: :-- venstre, --: højre. I en ::: table slår ^ en celle sammen med den over og < med den til venstre.",
  column: "Beskriver en kolonne i tabellen nedenunder: name= giver den et navn til formler, type=number gør den til tal, decimals= og unit= styrer visningen, og is= er en formel, fx is=\"antal * pris\".",
  heading: "Flere # giver et lavere niveau. {#navn} efter teksten giver et anker, som [tekst](#navn) kan linke til. Overskrifterne kommer med i indholdsfortegnelsen.",
  list: "Ryk ind med to mellemrum for et underpunkt. 1. giver en nummereret liste, og - [ ] et punkt, der kan krydses af.",
  quote: "> foran hver linje gør teksten til et citat.",
  block: "Teksten indtil ::: hører til blokken og kan få sit eget udseende i CSS: navn { … }. note giver en boks, page et sideskift, og table en tabel med formler.",
  image: "Billedet ligger inde i filen. Beskrivelsen læses op for den, der ikke kan se det, og kommer med i PDF'en. Tryk på billedet på siden for at skifte det.",
  field: "Et felt, man kan udfylde i PDF'en. name= er navnet på svaret, når svarene samles under Formular.",
  formula: "is= regner værdien ud, fx is=\"sum(above)\" eller is=\"antal * pris\". Indsæt › Genberegn formler opdaterer tallene.",
  link: "[tekst](adresse) giver et link. Adressen kan være https://…, mailto:… eller #anker i dokumentet.",
  text: "**fed**, *kursiv* og [link](https://…). En tom linje starter et nyt afsnit, og \\ sidst på linjen giver et linjeskift. Indsæt tilføjer billeder, tabeller og felter.",
};
let ctxOpen = false;
function showContext() {
  const box = $("#ctx");
  if (!box || !bodyEd) return;
  const st = bodyEd.state, pos = st.selection.main.head, line = st.doc.lineAt(pos);
  const text = line.text, off = pos - line.from, idx = line.number - 1;
  const lines = st.doc.toString().split("\n");
  // The block the line is in, from the ::: fences above.
  let block = null;
  { const stack = [];
    for (let i = 0; i < idx; i++) {
      const m = lines[i].match(/^\s*(:{3,})\s*([A-Za-zÆØÅæøå][\w-]*)?/);
      if (!m) continue;
      if (m[2]) stack.push({ fence: m[1].length, name: m[2] });
      else if (stack.length) stack.pop();
    }
    block = stack.length ? stack[stack.length - 1].name : null; }
  let what = "", tip = "text", buttons = [];
  const t = TB.find(lines, idx);
  const head = text.match(/^(#{1,6})\s/);
  const open = text.match(/^\s*:{3,}\s*([A-Za-zÆØÅæøå][\w-]*)/);
  if (t) {
    const rows = t.end - t.delim, row = idx < t.delim ? 0 : idx === t.delim ? null : idx - t.delim;
    const col = Math.min(TB.columnAt(text, off), t.cols - 1);
    what = row === null ? "Tabel · justeringslinjen" : row === 0 ? `Tabel · overskriftsrækken, kolonne ${col + 1} af ${t.cols}` : `Tabel · række ${row} af ${rows}, kolonne ${col + 1} af ${t.cols}`;
    tip = /\bis=/.test(text) ? "formula" : "table";
    const op = (name, label, icon) => h("button", { type: "button", class: "ctx-b", title: label, "aria-label": label, onclick: () => mdTableOp(name, idx, col) }, svgIcon(TICONS[icon], "pe-ic"));
    buttons = [op("rowBelow", "Ny række under", "rowBelow"), op("colRight", "Ny kolonne til højre", "colRight"), op("rowDel", "Slet rækken", "rowDel"), op("colDel", "Slet kolonnen", "colDel")];
  } else if (/^\s*::\s+column\b/.test(text)) { what = "Kolonne i tabellen"; tip = /\bis=/.test(text) ? "formula" : "column"; }
  else if (head) { what = `Overskrift, niveau ${head[1].length}`; tip = "heading"; }
  else if (open) { what = `Blok «${open[1]}»`; tip = "block"; }
  else if (/!\[[^\]]*\]\(asset:/.test(text)) { what = "Billede"; tip = "image"; }
  else if (/:(field|check|choice)\{/.test(text)) { what = "Formularfelt"; tip = "field"; }
  else if (/^\s*([-*+]|\d+[.)])\s/.test(text)) { what = /^\s*\d/.test(text) ? "Nummereret liste" : "Punktopstilling"; tip = "list"; }
  else if (/^\s*>/.test(text)) { what = "Citat"; tip = "quote"; }
  else if (/\[[^\]]*\]\([^)]*$|\[[^\]]*\]\([^)]*\)/.test(text)) { what = text.trim() ? "Afsnit med link" : ""; tip = "link"; }
  else what = text.trim() ? "Afsnit" : "Tom linje";
  if (block && !open) what += ` · i blokken «${block}»`;
  const info = h("button", { type: "button", class: "ctx-i" + (ctxOpen ? " on" : ""), "aria-expanded": String(ctxOpen), title: "Hjælp til det, markøren står i", "aria-label": "Hjælp",
    onclick: () => { ctxOpen = !ctxOpen; showContext(); } }, "?");
  box.replaceChildren(h("div", { class: "ctx-row" }, h("span", { class: "ctx-what" }, what), ...buttons, info),
    ctxOpen ? h("p", { class: "ctx-tip" }, CTX_TIPS[tip]) : "");
}
function mdTableOp(name, idx, col) {
  const L = S.body.split("\n");
  const target = TABLE_OPS[name](L, { bs: idx, col, cols: 0 });
  const text = L.join("\n");
  const doc = bodyEd.state.doc;
  let anchor;
  if (target) {
    const ln = L[target.line] || "";
    let n = -1, at = ln.length;
    for (let i = 0; i < ln.length; i++) { if (ln[i] === "\\") { i++; continue; } if (ln[i] === "|" && ++n === target.col) { at = i + 2; break; } }
    anchor = L.slice(0, target.line).join("\n").length + (target.line ? 1 : 0) + Math.min(at, ln.length);
  } else anchor = Math.min(text.length, L.slice(0, Math.min(idx, L.length - 1)).join("\n").length + (idx ? 1 : 0));
  bodyEd.dispatch({ changes: { from: 0, to: doc.length, insert: text }, selection: { anchor }, scrollIntoView: true });
  bodyEd.focus();
}

// ---------------------------------------------------------------- preview
let lastValid = null;
let renderCost = 0;
let refreshTimer;
// Long documents take longer to lay out, so wait a little longer while typing.
const refresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(render, Math.min(1200, 200 + renderCost * 2)); };
const pushToHost = debounce(() => { if (HOST && HOST.documentMode && HOST.change) HOST.change(assemble()); }, 400);
function changed() {
  if (quiet) return;
  if (live && !liveApplying) live.pushLocal();
  pushToHost();
  if (S.layout) { S.layout = null; toast("Den gemte opsætning (layout-sektionen) er fjernet, fordi dokumentet er ændret."); }
  if (S.signature && !S.signatureWarned) { S.signatureWarned = true; toast("Dokumentet er signeret. Ændringer kan gøre signaturen ugyldig."); }
  S.dirty = true;
  updateTitle();
  refresh();
  saveDraft();
}

function render() {
  // Not while a paragraph is open for editing on a page: after it.
  if (peBox) { refresh(); return; }
  const t0 = performance.now();
  pruneFonts();
  const added = fixFonts();
  if (added.length) { toast("Tilføjede indlejret font: " + added.join(", ")); syncEditors(); }
  const text = assemble();
  const info = pmdCheck.open(text);
  showProblems(info);
  if (info.valid) {
    lastValid = text;
    try {
      const fields = fieldsOf(pmdCheck.json());
      fieldLabels = new Map(fields.map((f) => [f.name, f.label || f.name]));
      $("#formbar").hidden = !fields.length;
    } catch { fieldLabels = new Map(); }
    view.update(text);
    peUnits = null;
    peRendered = { text, info, toc: S.tocMap };
    if (live) setTimeout(drawPresence, 0);
    $("#preview").classList.remove("stale");
  } else {
    $("#preview").classList.add("stale");
  }
  if (info.valid) { S.pages = info.pages; updateTitle(); }
  $("#stat").textContent = info.valid
    ? `${info.pages} ${info.pages === 1 ? "side" : "sider"} · ${(text.length / 1024).toFixed(0)} kB`
    : "Fejl i dokumentet – se listen nederst";
  if (!$("#tab-source").hidden) setEditor(sourceEd, foldAssets(text));
  if (!$("#tab-files").hidden) renderFiles();
  if (!$("#tab-form").hidden) renderForm();
  if (!$("#tab-check").hidden && info.valid) renderCheck();
  renderCost = performance.now() - t0;
}
let fieldLabels = new Map();

function foldAssets(text) {
  // The source tab shows base64 as one short line per asset.
  return text.replace(/(%PMD:asset \S+ \S+ base64\n)((?:(?!%PMD:).*\n)+)/g, (m, head, data) =>
    head + `[… ${data.split("\n").length - 1} linjer base64, ${(data.length * 0.74 / 1024).toFixed(0)} kB …]\n`);
}

function showProblems(info) {
  const list = $("#problems");
  list.innerHTML = "";
  const start = bodyStartLine();
  const diags = [];
  const map = S.tocMap || { at: -1, added: 0 };
  const outLen = S.body.split("\n").length + Math.max(0, map.added);
  const items = [];
  for (const p0 of info.problems || []) {
    const p = { ...p0 };
    const inBody = p.line >= start && p.line < start + outLen;
    if (inBody && map.at >= 0) {
      const idx = p.line - start; // 0-based line in the written body
      if (idx > map.at && idx <= map.at + map.added) p.line = start + map.at;
      else if (idx > map.at + map.added) p.line -= map.added;
    }
    let bodyLine = inBody ? p.line - start + 1 : null;
    // pmd-rs names the line where the block starts; point at the line with the character.
    const ch = p.code === "missing-glyph" && (/`([^`]+)`/.exec(p.message) || [])[1];
    if (bodyLine && ch) {
      const lines = S.body.split("\n");
      for (let i = bodyLine - 1; i < lines.length && i < bodyLine + 200; i++) if (lines[i].includes(ch)) { bodyLine = i + 1; break; }
    }
    items.push({ ...p, bodyLine, da: Problems.explain(p), fix: Problems.fixFor(p), severity: p.warning ? "warn" : "err" });
  }
  // Tips about Markdown habits that PMD reads differently.
  for (const t of Problems.lint(S.body)) items.push({ ...t, bodyLine: t.line, da: t.message, severity: "tip", message: "" });
  // Images whose description needs a look (decorative ones are shown under Tjek only).
  S.body.split("\n").forEach((l, i) => {
    for (const m of l.matchAll(/!\[((?:\\.|[^\]\\])*)\]\(asset:([a-z0-9][a-z0-9._-]*)\)/g)) {
      const adv = A11y.altAdvice(m[1].replace(/\\(.)/g, "$1"));
      if (adv && adv.level !== "info") items.push({ code: "tip-alt", bodyLine: i + 1, line: i + 1, da: adv.msg, severity: "tip", message: "", action: { label: "Beskriv", run: () => describeImageAt(i + 1, m[2]) } });
    }
  });

  const jump = (n) => {
    tab("body");
    const line = bodyEd.state.doc.line(Math.max(1, Math.min(n, bodyEd.state.doc.lines)));
    bodyEd.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    bodyEd.focus();
  };
  for (const it of items) {
    const where = it.bodyLine ? "Tekst, linje " + it.bodyLine : it.line ? "Filens linje " + it.line : "";
    const li = h("li", { class: it.severity },
      h("span", { class: "where" }, it.severity === "tip" ? "Tip · " + where : where),
      h("span", { class: "msg" }, " " + (it.da || it.message)),
      it.da && it.message ? h("small", { class: "orig" }, it.message + " [" + it.code + "]") : null);
    if (it.fix && it.bodyLine) {
      const same = items.filter((x) => x.code === it.code && x.fix && x.bodyLine);
      li.append(h("button", { class: "fix", title: same.length > 1 ? "Retter alle " + same.length + " steder" : "", onclick: (e) => {
        e.stopPropagation();
        // Fix every line with the same problem, from the bottom up so line numbers hold.
        const changes = [];
        if (it.fix.wholeBody) {
          let fence = false;
          for (let n = 1; n <= bodyEd.state.doc.lines; n++) {
            const line = bodyEd.state.doc.line(n);
            if (/^\s*`{3,}/.test(line.text)) fence = !fence;
            if (fence) continue;
            const next = it.fix(line.text);
            if (next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
          }
        } else for (const x of [...same].sort((a, b) => b.bodyLine - a.bodyLine)) {
          const line = bodyEd.state.doc.line(Math.min(x.bodyLine, bodyEd.state.doc.lines));
          const next = x.fix(line.text);
          if (next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
        }
        if (changes.length) {
          bodyEd.dispatch({ changes: changes.sort((a, b) => a.from - b.from) });
          clearTimeout(refreshTimer);
          render();
        }
      } }, same.length > 1 ? `Ret alle (${same.length})` : "Ret"));
    }
    if (it.action) li.append(h("button", { class: "fix", onclick: (e) => { e.stopPropagation(); it.action.run(); } }, it.action.label));
    if (it.code === "wrong-value") li.append(h("button", { class: "fix", onclick: (e) => { e.stopPropagation(); recalc(); } }, "Genberegn"));
    if (it.bodyLine) {
      li.classList.add("link");
      li.onclick = () => jump(it.bodyLine);
      const line = bodyEd.state.doc.line(Math.max(1, Math.min(it.bodyLine, bodyEd.state.doc.lines)));
      diags.push({ from: line.from, to: line.to, severity: it.severity === "err" ? "error" : it.severity === "warn" ? "warning" : "info", message: it.da || it.message });
    }
    list.append(li);
  }
  bodyEd.dispatch(setDiagnostics(bodyEd.state, diags));
  const errors = items.filter((i) => i.severity === "err").length;
  const others = items.length - errors;
  $("#problems-wrap").hidden = !items.length;
  $("#btn-problems").classList.toggle("only-tips", !errors);
  $("#problems-count").textContent = errors
    ? errors + (errors === 1 ? " fejl" : " fejl") + (others ? ` og ${others} tip` : "")
    : others + (others === 1 ? " tip" : " tips");
  // Open the list by itself the first time an error stays for a while.
  clearTimeout(showProblems.timer);
  if (errors && !showProblems.opened) showProblems.timer = setTimeout(() => { $("#problems").classList.add("open"); showProblems.opened = true; }, 2500);
  if (!items.length) $("#problems").classList.remove("open");
}

// ---------------------------------------------------------------- tabs
function tab(name) {
  for (const t of document.querySelectorAll(".tabs button")) {
    t.classList.toggle("on", t.dataset.tab === name);
    t.setAttribute("aria-selected", String(t.dataset.tab === name));
  }
  for (const p of document.querySelectorAll(".pane")) p.hidden = p.id !== "tab-" + name;
  if (name === "source") setEditor(sourceEd, foldAssets(assemble()));
  if (name === "files") renderFiles();
  if (name === "info") renderInfo();
  if (name === "check") renderCheck();
  if (name === "form") renderForm();
  document.body.dataset.tab = name;
}

function renderInfo() {
  const box = $("#tab-info");
  box.innerHTML = "";
  const field = (key, label, hint, type = "text") =>
    h("label", { class: "row" }, h("span", {}, label),
      h("input", { type, value: metaGet(key), placeholder: hint, oninput: (e) => { metaSet(key, e.target.value.trim()); changed(); } }));
  box.append(
    h("h2", {}, "Dokumentinfo"),
    field("title", "Titel", "Dokumentets titel"),
    field("subject", "Emne", "Hvad dokumentet handler om, i én sætning"),
    field("date", "Dato", "", "date"),
    field("lang", "Sprog", "da"),
  );
  const authors = S.meta.filter(([k]) => k === "author").map(([, v]) => v).join(", ");
  const kws = S.meta.filter(([k]) => k === "keyword").map(([, v]) => v).join(", ");
  const multi = (key, label, value) => h("label", { class: "row" }, h("span", {}, label),
    h("input", { value, placeholder: "Adskil med komma", oninput: (e) => {
      S.meta = S.meta.filter(([k]) => k !== key);
      for (const v of e.target.value.split(",").map((x) => x.trim()).filter(Boolean)) S.meta.push([key, v]);
      changed();
    } }));
  box.append(multi("author", "Forfattere", authors), multi("keyword", "Nøgleord", kws));
  box.append(
    h("h2", {}, "Dansk orddeling"),
    h("label", { class: "check" },
      h("input", { type: "checkbox", checked: S.hyphenate, onchange: (e) => { S.hyphenate = e.target.checked; changed(); } }),
      " Indsæt bløde bindestreger, når filen gemmes og vises"),
    h("p", { class: "hint" }, "Bindestregerne vises kun, hvor en linje faktisk brydes. De står ikke i editoren, men bliver skrevet i filen."),
  );
  const other = S.meta.filter(([k]) => !["title", "subject", "date", "lang", "author", "keyword"].includes(k));
  if (other.length) {
    box.append(h("h2", {}, "Andre felter"), h("ul", { class: "plain" }, other.map(([k, v]) => h("li", {}, h("code", {}, k), ": " + v))));
  }
}

function renderFiles() {
  const box = $("#tab-files");
  box.innerHTML = "";
  box.append(h("div", { class: "head" }, h("h2", {}, "Indlejrede filer"),
    h("button", { onclick: insertImage }, "Tilføj billede…")));
  if (!S.assets.length) box.append(h("p", { class: "hint" }, "Ingen filer endnu."));
  const used = (id) => S.body.includes("asset:" + id) || S.style.includes("asset:" + id);
  for (const a of S.assets) {
    const kb = a.encoding === "base64" ? (a.lines.join("").length * 0.75) / 1024 : a.lines.join("\n").length / 1024;
    let thumb = h("div", { class: "thumb" }, a.type.startsWith("font/") ? "Aa" : "?");
    if (a.type.startsWith("image/")) {
      const src = a.encoding === "base64" ? `data:${a.type};base64,${a.lines.join("")}` : `data:${a.type};charset=utf-8,${encodeURIComponent(a.lines.join("\n"))}`;
      thumb = h("img", { class: "thumb", src, alt: "" });
    }
    box.append(h("div", { class: "asset" + (used(a.id) ? "" : " unused") }, thumb,
      h("div", { class: "meta" }, h("b", {}, a.id), h("small", {}, `${a.type} · ${kb.toFixed(1)} kB${used(a.id) ? "" : " · bruges ikke"}`)),
      a.type.startsWith("image/") ? h("button", { title: "Indsæt i teksten", onclick: () => insertText(`![](asset:${a.id})`) }, "Indsæt") : null,
      h("button", { class: "danger", title: "Fjern", onclick: () => {
        const remove = () => { S.assets = S.assets.filter((x) => x !== a); changed(); renderFiles(); };
        if (!used(a.id)) return remove();
        modal(h("p", {}, `"${a.id}" bruges i dokumentet. Fjern alligevel?`), [["Annuller", "cancel"], ["Fjern", "ok", "danger"]])
          .then((r) => r === "ok" && remove());
      } }, "Fjern")));
  }
}

function renderForm() {
  const box = $("#tab-form");
  box.innerHTML = "";
  const names = [...S.body.matchAll(/:(field|check|choice)\{([^}]*)\}/g)].map((m) => {
    const name = (/name=("[^"]*"|\S+)/.exec(m[2]) || [])[1];
    return name && { kind: m[1], name: name.replace(/"/g, "") };
  }).filter(Boolean);
  const uniq = [...new Map(names.map((n) => [n.name, n])).values()];
  box.append(h("div", { class: "head" }, h("h2", {}, "Formular"),
    S.form.length ? h("button", { onclick: () => { S.form = []; changed(); render(); } }, "Ryd alle svar") : null));
  if (!uniq.length) {
    box.append(h("p", { class: "hint" }, "Dokumentet har ingen formularfelter. Brug Indsæt → Tekstfelt, Afkrydsning eller Valgmulighed."));
  } else {
    box.append(h("p", { class: "hint" }, "Udfyld felterne direkte i sidevisningen. Svarene ligger i filens egen formularsektion, så siderne ikke flytter sig."));
    const t = h("table", { class: "grid" }, h("tr", {}, h("th", {}, "Felt"), h("th", {}, "Type"), h("th", {}, "Svar")));
    const kindDa = { field: "Tekst", check: "Afkrydsning", choice: "Valg" };
    for (const n of uniq) t.append(h("tr", {}, h("td", {}, h("code", {}, n.name)), h("td", {}, kindDa[n.kind]),
      h("td", {}, (S.form.find(([k]) => k === n.name) || [])[1] || "—")));
    box.append(t);
  }
  box.append(h("h2", {}, "Saml svar fra mange formularer"),
    h("p", { class: "hint" }, "Vælg de udfyldte filer, både .pmd og PDF'er udfyldt i fx Adobe Reader eller Preview. Svarene samles i én tabel, som kan hentes som CSV til Excel eller Numbers. Har du formularen åben her, bruges dens spørgsmål som kolonnenavne."),
    h("button", { onclick: collectDialog }, "Vælg udfyldte filer…"));
}


// ---------------------------------------------------------------- appearance
function lookSettings() { return Look.parse(S.style) || { ...Look.DEFAULTS }; }
function setLook(patch) {
  const st = { ...lookSettings(), ...patch };
  S.style = Look.apply(S.style, st, S.meta);
  pruneFonts();
  quiet = true; setEditor(styleEd, S.style); quiet = false;
  changed();
}
// The document's fonts, for the samples in the Tilpas panel and the editor on the pages.
function uiFonts() {
  if (!("FontFace" in window)) return;
  for (const [fam, file] of [["PMD Serif", "NotoSerif"], ["PMD Sans", "NotoSans"]]) {
    for (const [style, weight, suffix] of [["normal", 400, "Regular"], ["normal", 700, "Bold"], ["italic", 400, "Italic"], ["italic", 700, "BoldItalic"]]) {
      const bytes = fontBytes[`${file}-${suffix}-LGC.ttf`] || fontBytes[`${file}-${suffix}.ttf`];
      if (!bytes) continue;
      try { const f = new FontFace(fam, bytes, { style, weight: String(weight) }); document.fonts.add(f); f.load().catch(() => {}); } catch {}
    }
  }
}

// ---------------------------------------------------------------- the Tilpas panel
// View (Markdown, both, pages) and the look of the document, with choices
// drawn as what they do, a live miniature of the first page, and the
// document itself laid out again on every change.
const VIEWS = [
  ["md", "Markdown", '<path d="M4 6.5h16v11H4z"/><path d="M7 14.5v-5l2.5 3 2.5-3v5M15.5 9.5v5M13.5 12.5l2 2 2-2"/>'],
  ["both", "Begge", '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M12 5v14M6 9h3.5M6 12h3.5M14.5 9h3.5M14.5 12h3.5"/>'],
  ["pages", "Sider", '<rect x="6" y="3.5" width="12" height="17" rx="1.5"/><path d="M9 8h6M9 11h6M9 14h4"/>'],
];
const narrow = () => matchMedia("(max-width: 820px)").matches;
function setView(v, remember = true) {
  if (!VIEWS.some(([k]) => k === v)) v = narrow() ? "pages" : "both";
  document.body.dataset.view = v;
  if (remember) try { localStorage.setItem("pmd.view", v); } catch {}
  for (const b of document.querySelectorAll("[data-view-choice]")) {
    b.classList.toggle("on", b.dataset.viewChoice === v);
    b.setAttribute("aria-pressed", String(b.dataset.viewChoice === v));
  }
  peClose(true);
}
function initialView() {
  let v = null;
  try { v = localStorage.getItem("pmd.view"); } catch {}
  setView(v, false);
}

const svgIcon = (inner, cls = "pic") => { const s = h("span", { class: cls, "aria-hidden": "true" }); s.innerHTML = `<svg viewBox="0 0 24 24">${inner}</svg>`; return s; };
// A page drawn small, with something on it.
const pageIcon = (inner, w = 14, hgt = 19) => svgIcon(`<rect x="${12 - w / 2}" y="${12 - hgt / 2}" width="${w}" height="${hgt}" rx="1.2" class="paper"/>${inner}`);
const lines = (x0, x1, ys, extra = "") => ys.map((y) => `<path d="M${x0} ${y}H${x1}" ${extra}/>`).join("");

let thumbTimer;
function updateThumb() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => {
    const box = $("#custom .cthumb");
    if (!box || $("#custom").hidden) return;
    try {
      const info = pmdThumb.open(assemble({ hyphenate: false }));
      if (info.valid) { box.innerHTML = pmdThumb.page(0); box.style.aspectRatio = info.width + " / " + info.height; }
    } catch (e) { console.warn(e); }
  }, 120);
}

function renderCustom() {
  const box = $("#custom");
  const keep = box.querySelector(".cbody") ? box.querySelector(".cbody").scrollTop : 0;
  box.innerHTML = "";
  const st = lookSettings();
  const managed = !!Look.parse(S.style);
  const set = (patch) => { setLook(patch); renderCustom(); };
  // A row of choices, each drawn as what it does.
  const chips = (key, options, cls = "") => h("div", { class: "chips " + cls, role: "group" },
    options.map(([v, label, icon, extra]) => h("button", {
      type: "button", class: "chip" + (String(st[key]) === String(v) ? " on" : ""), "aria-pressed": String(String(st[key]) === String(v)),
      title: (extra && extra.title) || label, style: extra && extra.style, onclick: () => set({ [key]: v }),
    }, icon || null, h("span", {}, label))));
  const row = (label, ...kids) => h("div", { class: "crow" }, h("div", { class: "clabel" }, label), h("div", { class: "cval" }, ...kids));
  const range = (key, min, max, step, fmt) => h("div", { class: "crange" },
    h("input", { type: "range", min, max, step, value: st[key], "aria-label": key,
      oninput: (e) => { e.target.nextSibling.textContent = fmt(Number(e.target.value)); setLookLive({ [key]: Number(e.target.value) }); },
      onchange: (e) => set({ [key]: Number(e.target.value) }) }),
    h("output", {}, fmt(Number(st[key]))));
  const sw = ["#1d1d1f", "#2e6e5a", "#1f4e79", "#7a3e9d", "#a33b2f", "#b36b00"];
  const fam = (f) => (f === "sans" ? "PMD Sans" : "PMD Serif");
  const sizes = { A4: [14, 19.8], A5: [11, 15.5], letter: [14.5, 18.7], legal: [12, 20] };
  const dot = { "bottom-center": [12, 19.5], "bottom-right": [16, 19.5], "bottom-left": [8, 19.5], "top-right": [16, 4.5] };

  box.append(
    h("div", { class: "chead" },
      h("div", { class: "seg views", role: "group", "aria-label": "Visning" },
        VIEWS.map(([k, label, icon]) => h("button", { type: "button", id: "view-" + k, "data-view-choice": k, class: document.body.dataset.view === k ? "on" : "", "aria-pressed": String(document.body.dataset.view === k), onclick: () => setView(k) },
          svgIcon(icon, "vic"), h("span", {}, label)))),
      h("button", { type: "button", id: "custom-done", class: "cdone primary", onclick: () => closeCustom() }, "Færdig")),
    h("div", { class: "cbody" },
      h("div", { class: "cpreview" }, h("div", { class: "cthumb", "aria-label": "Første side, som den ser ud nu", role: "img" })),
      h("div", { class: "csettings" },
        managed ? null : h("p", { class: "cnote" }, "Dokumentet har sin egen CSS. Dine valg lægges ovenpå."),
        h("h3", {}, "Side"),
        row("Papir", chips("size", Object.entries(sizes).map(([k, [w, hh]]) => [k, k === "letter" ? "Letter" : k === "legal" ? "Legal" : k, pageIcon("", w, hh)]))),
        row("Retning", h("div", { class: "chips" },
          [[false, "Stående", pageIcon(lines(8, 16, [8, 11, 14]))], [true, "Liggende", svgIcon(`<rect x="2.5" y="6" width="19" height="13" rx="1.2" class="paper"/>${lines(6, 18, [10, 13, 16])}`)]].map(([v, label, icon]) =>
            h("button", { type: "button", class: "chip" + (st.landscape === v ? " on" : ""), "aria-pressed": String(st.landscape === v), onclick: () => set({ landscape: v }) }, icon, h("span", {}, label))))),
        row("Margener", chips("margin", [15, 20, 25, 30, 35].map((m) => {
          const i = 1 + (m - 15) / 5 * 0.9;
          return [m, m + " mm", pageIcon(`<rect x="${5 + i}" y="${2.1 + i}" width="${14 - 2 * i}" height="${19.8 - 2 * i}" class="area"/>`)];
        }), "small")),
        h("h3", {}, "Skrift"),
        row("Brødtekst", chips("bodyFont", [["serif", "Med fødder", h("b", { class: "aa", style: `font-family:"${fam("serif")}"` }, "Aa")], ["sans", "Uden fødder", h("b", { class: "aa", style: `font-family:"${fam("sans")}"` }, "Aa")]], "big")),
        row("Overskrifter", chips("headingFont", [["same", "Som teksten", h("b", { class: "aa", style: `font-family:"${fam(st.bodyFont)}"` }, "Aa")], ["serif", "Med fødder", h("b", { class: "aa", style: `font-family:"${fam("serif")}"` }, "Aa")], ["sans", "Uden fødder", h("b", { class: "aa", style: `font-family:"${fam("sans")}"` }, "Aa")]], "big")),
        row("Størrelse", range("fontSize", 8, 14, 0.5, (v) => String(v).replace(".", ",") + " pt")),
        row("Linjeafstand", range("lineHeight", 1.1, 2, 0.05, (v) => v.toFixed(2).replace(".", ","))),
        row("Justering", chips("align", [["start", "Venstre", svgIcon(lines(5, 19, [7, 13]) + lines(5, 15, [10, 16]))], ["justify", "Lige margener", svgIcon(lines(5, 19, [7, 10, 13]) + lines(5, 13, [16]))]])),
        row("Afsnit", chips("paragraphs", [["space", "Luft imellem", svgIcon(lines(5, 19, [5.5, 8.5]) + lines(5, 19, [14.5, 17.5]))], ["indent", "Indrykning", svgIcon(lines(9, 19, [6]) + lines(5, 19, [9, 12]) + lines(9, 19, [15]) + lines(5, 19, [18]))]])),
        h("h3", {}, "Farve på overskrifter og links"),
        h("div", { class: "swatches" },
          sw.map((c) => h("button", { type: "button", class: "swatch" + (st.accent === c ? " on" : ""), style: `background:${c}`, title: c, "aria-label": "Farve " + c, "aria-pressed": String(st.accent === c), onclick: () => set({ accent: c }) })),
          h("input", { type: "color", "aria-label": "Vælg en anden farve", value: st.accent, onchange: (e) => set({ accent: e.target.value }) })),
        h("h3", {}, "Sidetal, sidehoved og sidefod"),
        row("Sidetal", chips("pageNumbers", [["none", "Ingen", pageIcon("")], ...Object.entries(dot).map(([k, [x, y]]) =>
          [k, { "bottom-center": "Nederst", "bottom-right": "Nederst højre", "bottom-left": "Nederst venstre", "top-right": "Øverst højre" }[k], pageIcon(`<circle cx="${x}" cy="${y}" r="1.5" class="mark"/>`)])], "small")),
        st.pageNumbers === "none" ? null : row("Format", chips("pageFormat", [["n", "1"], ["side-n", "Side 1"], ["n-af-m", "1 / 5"], ["side-n-af-m", "Side 1 af 5"]], "text")),
        row("Sidehoved", chips("header", [["none", "Intet", pageIcon("")], ["title", "Titel", pageIcon(lines(7.5, 13, [4.5], 'class="mark"'))], ["title-date", "Titel og dato", pageIcon(lines(7.5, 12, [4.5], 'class="mark"') + lines(14, 16.5, [4.5], 'class="mark"'))]], "small")),
        h("label", { class: "cswitch" }, h("input", { type: "checkbox", checked: !!st.firstPage, onchange: (e) => set({ firstPage: e.target.checked }) }), h("span", {}, "Også på første side")),
        row("Sidefod", h("input", { class: "ctext", value: st.footerText || "", placeholder: "Fx skolens navn", onchange: (e) => set({ footerText: e.target.value.replace(/["\\]/g, "") }) })),
        h("h3", {}, "Tabeller"),
        row("Streger", chips("tables", [["lines", "Linjer", svgIcon(`<path d="M3.5 7h17M3.5 11.5h17M3.5 16h17" />`)], ["grid", "Gitter", svgIcon(`<rect x="3.5" y="5" width="17" height="14"/><path d="M3.5 9.7h17M3.5 14.3h17M9.2 5v14M14.8 5v14"/>`)], ["plain", "Ingen", svgIcon(`<path d="M5 7.5h3M10.5 7.5h3M16 7.5h3M5 12h3M10.5 12h3M16 12h3M5 16.5h3M10.5 16.5h3M16 16.5h3"/>`)]])),
        row("Tal", chips("numbers", [["da", "1.234,50"], ["en", "1234.50"]], "text")),
        h("div", { class: "cfoot" },
          h("button", { type: "button", onclick: () => { closeCustom(); if (document.body.dataset.view === "pages") setView(narrow() ? "md" : "both"); tab("style"); } }, "Rediger CSS…"),
          managed ? h("button", { type: "button", onclick: () => { S.style = Look.strip(S.style); pruneFonts(); quiet = true; setEditor(styleEd, S.style); quiet = false; changed(); renderCustom(); } }, "Fjern valgene") : null))));
  box.querySelector(".cbody").scrollTop = keep;
  updateThumb();
}
// While a slider moves: the miniature follows at once, the pages a moment later.
const setLookLive = debounce((patch) => setLook(patch), 90);

function openCustom() {
  peClose(true);
  const box = $("#custom"), btn = $("#btn-custom");
  renderCustom();
  box.hidden = false;
  btn.classList.add("open"); btn.setAttribute("aria-expanded", "true");
  placeCustom();
  addEventListener("pointerdown", outsideCustom, true);
  box.querySelector(".views .on, .views button").focus({ preventScroll: true });
}
function placeCustom() {
  const box = $("#custom"), btn = $("#btn-custom");
  if (box.hidden) return;
  if (narrow()) { box.style.left = box.style.top = ""; return; }
  const r = btn.getBoundingClientRect(), w = box.offsetWidth;
  box.style.top = Math.round(r.bottom + 6) + "px";
  box.style.left = Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))) + "px";
}
function closeCustom() {
  const box = $("#custom"), btn = $("#btn-custom");
  if (box.hidden) return;
  box.hidden = true;
  btn.classList.remove("open"); btn.setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", outsideCustom, true);
}
function outsideCustom(e) {
  const box = $("#custom");
  // The pages stay usable beside the panel on a wide screen: look while choosing.
  if (box.contains(e.target) || $("#btn-custom").contains(e.target)) return;
  if (!narrow() && e.target.closest("#preview")) return;
  closeCustom();
}

// ---------------------------------------------------------------- editing on the pages
// A click on a page opens a small editor over that paragraph, heading or
// list item: rich text for plain text with bold, italic, code and links;
// the Markdown itself for tables, fields and the like.
let peUnits = null, peRendered = null, peBox = null;
function peMap() {
  if (peUnits) return peUnits;
  if (!peRendered) return null;
  const { text, info, toc } = peRendered;
  const all = text.split("\n");
  const bh = all.indexOf("%PMD:body");
  let end = all.findIndex((l, i) => i > bh && /^%PMD:/.test(l));
  const body = all.slice(bh + 1, end < 0 ? all.length : end);
  const list = PE.locate(PE.units(pmdView.json().body), body, bh + 2);
  const pages = [];
  for (let i = 0; i < info.pages; i++) pages.push(pmdView.text(i));
  const look = Look.parse(S.style);
  const m = look ? Number(look.margin) : Number((S.style.match(/@page[^}]*?margin:\s*([\d.]+)mm/) || [])[1]);
  PE.place(list, pages, { width: info.width, height: info.height, margin: (m || 20) * 72 / 25.4 });
  // From the body as laid out to the body in the editor: the table of
  // contents is filled in only for the pages.
  let tocEnd = -1;
  if (toc && toc.at >= 0) { tocEnd = toc.at + 1; while (tocEnd < body.length && !/^:{3,}\s*$/.test(body[tocEnd])) tocEnd++; }
  const map = (i) => (toc && toc.at >= 0 && i > toc.at ? (i <= tocEnd ? null : i - toc.added) : i);
  for (const u of list) { u.bs = map(u.s); u.be = map(u.e); if (u.bs === null || u.be === null) u.locked = true; }
  return (peUnits = list.filter((u) => !u.locked));
}

function peFamily() {
  const look = lookSettings();
  return look.bodyFont === "sans" ? '"PMD Sans", system-ui, sans-serif' : '"PMD Serif", Georgia, serif';
}
function peClose(commit) {
  if (!peBox) return;
  const b = peBox; peBox = null;
  if (commit) b.commit(); else b.el.remove();
  if (live) live.lock(null);
}
function peWrite(fn) {
  const lines = S.body.split("\n");
  fn(lines);
  S.body = lines.join("\n").replace(/\n{3,}/g, "\n\n");
  quiet = true; setEditor(bodyEd, S.body); quiet = false;
  changed();
  clearTimeout(refreshTimer);
  render();
}

function peOpen(u, pageEl, opts = {}) {
  peClose(true);
  if (live && live.role === "read") { toast("Du har kun læseadgang."); return; }
  const lockedBy = liveLockedBy(u);
  if (lockedBy) { toast(`${lockedBy.name} skriver her lige nu.`); return; }
  const info = peRendered.info;
  const s = pageEl.clientWidth / info.width;
  const pi = Number(pageEl.dataset.index);
  const b = (u && u.boxes.find((x) => x.page === pi)) || (u && u.boxes[0]) || opts.at;
  const look = lookSettings();
  const marginPt = (Number(look.margin) || 20) * 72 / 25.4;
  const cell = u && u.type === "cell";
  let left = Math.max(4, Math.min(b.x0, marginPt) * s - 8);
  let width = Math.min(pageEl.clientWidth - left - 4, (info.width - marginPt) * s - left + 8);
  if (cell) {
    left = Math.max(4, b.x0 * s - 7);
    width = Math.min(pageEl.clientWidth - left - 4, Math.max((b.x1 - b.x0) * s + 16, 130));
  }
  const lines = S.body.split("\n");
  const raw = opts.raw || (u && u.kind === "raw");
  const el = h("div", { class: "pe-box" + (raw ? " raw" : ""), style: `left:${left}px;top:${Math.max(2, b.y0 * s - 6)}px;width:${width}px` });
  const fontPx = (b.size || Number(look.fontSize) || 11) * s;
  let field, before;
  if (raw) {
    const src = cell ? TB.split(lines[u.bs]).cells[u.col] || "" : u ? lines.slice(u.bs, u.be + 1).join("\n") : "";
    field = h("textarea", { class: "pe-raw", spellcheck: "false", "aria-label": "Markdown for dette afsnit" });
    field.value = src;
    before = src;
    const fit = () => { field.style.height = "auto"; field.style.height = field.scrollHeight + 2 + "px"; };
    field.addEventListener("input", fit);
    requestAnimationFrame(fit);
  } else {
    field = h("div", { class: "pe-text" + (u && u.type === "heading" ? " heading" : ""), contenteditable: "true", role: "textbox", "aria-multiline": "false",
      "aria-label": u ? (u.type === "heading" ? "Overskrift" : cell ? `Celle, række ${u.row + 1}, kolonne ${u.col + 1}` : "Afsnit") : "Nyt afsnit",
      style: `font-family:${u && u.type === "heading" && look.headingFont !== "same" ? (look.headingFont === "sans" ? '"PMD Sans", sans-serif' : '"PMD Serif", serif') : peFamily()};font-size:${fontPx}px;line-height:${u && u.type === "heading" ? 1.25 : Number(look.lineHeight) || 1.45}` });
    field.innerHTML = opts.html != null ? opts.html : u ? PE.toHtml(u.content) : "";
    before = opts.html != null ? null : field.innerHTML;
  }
  const btn = (label, title, fn, cls = "") => h("button", { type: "button", class: "pe-btn " + cls, title, "aria-label": title, onpointerdown: (e) => e.preventDefault(), onclick: fn }, label);
  const bar = h("div", { class: "pe-bar" },
    raw ? null : btn(h("b", {}, "B"), "Fed (⌘B)", () => document.execCommand("bold")),
    raw ? null : btn(h("i", {}, "I"), "Kursiv (⌘I)", () => document.execCommand("italic")),
    raw ? null : btn(svgIcon('<path d="M10 14l4-4M8.5 11.5l-2 2a3 3 0 0 0 4.2 4.2l2-2M15.5 12.5l2-2a3 3 0 0 0-4.2-4.2l-2 2"/>', "pe-ic"), "Link", async () => {
      const sel = getSelection();
      const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      box.busy = true;
      const url = await ask("Link til (https://…)", "https://");
      box.busy = false;
      if (!url || !range) return;
      sel.removeAllRanges(); sel.addRange(range);
      if (range.collapsed) document.execCommand("insertHTML", false, `<a href="${url.replace(/"/g, "%22")}">${url.replace(/[<&]/g, "")}</a>`);
      else document.execCommand("createLink", false, url);
      field.focus();
    }),
    cell ? h("span", { class: "pe-group", role: "group", "aria-label": "Tabel" },
      btn(svgIcon(TICONS.rowAbove, "pe-ic"), "Ny række over", () => tableOp("rowAbove")),
      btn(svgIcon(TICONS.rowBelow, "pe-ic"), "Ny række under", () => tableOp("rowBelow")),
      btn(svgIcon(TICONS.colLeft, "pe-ic"), "Ny kolonne til venstre", () => tableOp("colLeft")),
      btn(svgIcon(TICONS.colRight, "pe-ic"), "Ny kolonne til højre", () => tableOp("colRight")),
      btn(svgIcon(TICONS.rowDel, "pe-ic"), "Slet rækken", () => tableOp("rowDel")),
      btn(svgIcon(TICONS.colDel, "pe-ic"), "Slet kolonnen", () => tableOp("colDel"))) : null,
    u && !raw && !cell ? btn("Markdown", "Vis afsnittet som Markdown", () => { const uu = u; peClose(true); requestAnimationFrame(() => { const m = peMap(); const again = m && m.find((x) => x.bs === uu.bs); peOpen(again || uu, pageEl.isConnected ? pageEl : document.querySelector(`.pmdv-page[data-index="${pi}"]`), { raw: true }); }); }, "pe-md") : null,
    h("span", { class: "pe-sp" }),
    u ? btn("⋯", "Flere valg", (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      const uu = u, pg = pageEl;
      peClose(true);
      requestAnimationFrame(() => {
        const m = peMap() || [];
        const again = m.find((x) => x.bs === uu.bs && x.col === uu.col) || uu;
        const bx = again.boxes[0];
        const pr = pg.getBoundingClientRect(), sc = pr.width / peRendered.info.width;
        const fake = { clientX: pr.left + ((bx.x0 + bx.x1) / 2) * sc, clientY: pr.top + ((bx.y0 + bx.y1) / 2) * sc, target: pg };
        showMenu(r.left, r.bottom + 4, menuAt(fake, pg));
      });
    }, "pe-more") : null,
    btn("Annuller", "Annuller (Esc)", () => peClose(false), "pe-cancel"),
    btn("Færdig", "Færdig (⌘Enter)", () => peClose(true), "pe-ok primary"));
  el.append(bar, field);

  const box = {
    el,
    commit() {
      el.remove();
      if (cell) {
        const text = raw ? field.value.replace(/\s*\n\s*/g, " ").trim() : PE.clean(PE.toMd(field)).replace(/\\\n/g, " ").replace(/^\\(?=[-+#>%|]|\d+[.)])/, "");
        const changedText = raw ? field.value !== before : field.innerHTML !== before;
        if (!changedText && !box.op) return;
        let target = null;
        peWrite((L) => {
          if (changedText) TB.setCell(L, u.bs, u.col, text, u.cols);
          if (box.op) target = TABLE_OPS[box.op](L, u);
        });
        if (target) requestAnimationFrame(() => peOpenCell(target.line, target.col));
        return;
      }
      if (raw) {
        if (field.value === before) return;
        const repl = field.value.replace(/\r/g, "");
        peWrite((L) => {
          if (u) L.splice(u.bs, u.be - u.bs + 1, ...(repl.trim() ? repl.split("\n") : []));
          else if (repl.trim()) L.splice(opts.insertAt ?? L.length, 0, "", ...repl.split("\n"), "");
        });
        return;
      }
      if (before !== null && field.innerHTML === before) return;
      let md = PE.clean(PE.toMd(field));
      if (u && u.type === "heading") md = md.replace(/\\\n/g, " ");
      // Lines after a line break keep the quote marks, or the list item's indent.
      const cont = (pre) => pre.replace(/#{1,6}\s+$/, "").replace(/(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, (m) => " ".repeat(m.length));
      const withPre = (pre, md, suf = "") => md.split("\n").map((l, i) => (i ? cont(pre) : pre) + l).join("\n").concat(suf).split("\n");
      peWrite((L) => {
        if (u) {
          const pre = PE.prefixOf(L[u.bs]);
          const suf = u.type === "heading" ? PE.suffixOf(L[u.be]) : "";
          if (!md) {
            L.splice(u.bs, u.be - u.bs + 1);
            if (u.bs > 0 && !(L[u.bs - 1] || "").trim() && !(L[u.bs] || "").trim()) L.splice(u.bs, 1);
          } else L.splice(u.bs, u.be - u.bs + 1, ...withPre(pre, md, suf));
        } else if (md) {
          const at = opts.insertAt ?? L.length;
          const pre = opts.prefix || "";
          if (pre) L.splice(at, 0, ...withPre(pre, md));
          else L.splice(at, 0, ...(at > 0 && (L[at - 1] || "").trim() ? [""] : []), ...md.split("\n"), ...((L[at] || "").trim() ? [""] : []));
        }
      });
    },
  };
  peBox = box;
  if (live && u) live.lock(u.bs, u.be);
  function tableOp(op) { box.op = op; peClose(true); }
  field.addEventListener("keydown", (e) => {
    if (cell && e.key === "Tab") {
      // To the next cell, or the one before.
      e.preventDefault();
      const m = peMap() || [];
      const cells = m.filter((x) => x.type === "cell" && x.table === u.table);
      const i = cells.findIndex((x) => x.bs === u.bs && x.col === u.col);
      const next = cells[i + (e.shiftKey ? -1 : 1)];
      peClose(true);
      if (next) requestAnimationFrame(() => peOpenCell(next.bs, next.col));
      return;
    }
    if (cell && e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); peClose(true); return; }
    if (!raw && e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      if (cell || (u && u.type === "heading")) return;
      document.execCommand("insertLineBreak");
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); peClose(false); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); peClose(true); }
    else if (!raw && e.key === "Enter" && !e.shiftKey) {
      // A new paragraph or list item after this one, with the text after the cursor.
      e.preventDefault();
      const sel = getSelection();
      if (!sel.rangeCount) return;
      const r = document.createRange();
      r.setStart(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
      r.setEnd(field, field.childNodes.length);
      const tmp = h("div");
      tmp.append(r.extractContents());
      const rest = tmp.innerHTML.replace(/<br>$/, "");
      const linesNow = S.body.split("\n");
      const pre = u ? PE.prefixOf(linesNow[u.bs]) : "";
      const listPre = u && u.ctx && u.ctx.list ? PE.nextPrefix(pre) : "";
      const ob = el.getBoundingClientRect(), pb = pageEl.getBoundingClientRect();
      const y = (ob.bottom - pb.top) / s;
      const removedAll = !PE.clean(PE.toMd(field));
      const startLine = u ? u.bs : null;
      peClose(true);
      // The line of this unit after the write: one line, or none if emptied.
      const written = removedAll ? 0 : u && u.type === "heading" ? 1 : PE.clean(PE.toMd(field)).split("\n").length;
      const at = u ? startLine + written : S.body.split("\n").length;
      requestAnimationFrame(() => {
        const pg = document.querySelector(`.pmdv-page[data-index="${pi}"]`) || pageEl;
        peOpen(null, pg, { html: rest, insertAt: at, prefix: listPre, at: { page: pi, x0: b.x0, y0: y + 2, x1: b.x1, y1: y + 14, size: u && u.type !== "heading" ? b.size : Number(look.fontSize) || 11 } });
      });
    }
  });
  // A press on the editor's own buttons may take the focus for a moment.
  el.addEventListener("pointerdown", () => { box.pressing = true; setTimeout(() => { box.pressing = false; }, 600); }, true);
  el.addEventListener("focusout", () => setTimeout(() => {
    if (box.pressing) return;
    if (peBox === box && !box.busy && !el.contains(document.activeElement)) peClose(true);
  }, 0));
  if (!raw) field.addEventListener("paste", (e) => {
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData.getData("text/plain") || "").replace(/\s*\n\s*/g, " "));
  });
  pageEl.append(el);
  field.focus();
  if (!raw) {
    const r = document.createRange();
    r.selectNodeContents(field); r.collapse(false);
    if (opts.html != null) r.setStart(field, 0), r.collapse(true);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }
  if (u && document.body.dataset.view === "both" && bodyEd) {
    const ln = Math.min(bodyEd.state.doc.lines, u.bs + 1);
    bodyEd.dispatch({ selection: { anchor: bodyEd.state.doc.line(ln).from }, scrollIntoView: true });
  }
}

// Pictures on the pages are in the same order as in the text.
function imageTargets() {
  const out = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    if (n.type === "image") out.push({ target: n.target || "", alt: n.alt || "" });
    for (const [k, v] of Object.entries(n)) if (v && typeof v === "object") walk(v);
  };
  walk(pmdView.json().body);
  return out;
}
function peImage(imgEl, pageEl) {
  peClose(true);
  const all = [...document.querySelectorAll("#pages svg image")];
  const k = all.indexOf(imgEl);
  const targets = imageTargets();
  const t = targets[k];
  if (!t || !t.target.startsWith("asset:")) { toast("Billedet kan ikke findes i teksten."); return; }
  const id = t.target.slice(6);
  const pr = pageEl.getBoundingClientRect(), ir = imgEl.getBoundingClientRect();
  const el = h("div", { class: "pe-box pe-img", style: `left:${ir.left - pr.left - 4}px;top:${ir.top - pr.top - 4}px;width:${ir.width + 8}px;height:${ir.height + 8}px` });
  const close = () => { el.remove(); if (peBox === box) peBox = null; };
  const btn = (label, fn, cls = "") => h("button", { type: "button", class: "pe-btn " + cls, onclick: fn }, label);
  const bar = h("div", { class: "pe-bar" },
    btn("Skift billede…", async () => {
      close();
      const [f] = await pickFiles({ accept: "image/png,image/jpeg,image/svg+xml", multiple: false });
      if (!f) return;
      const data = await readImage(f);
      if (!data) return;
      const a = S.assets.find((x) => x.id === id);
      if (!a) return;
      Object.assign(a, data);
      changed(); clearTimeout(refreshTimer); render();
      toast("Billedet er skiftet. Alle steder, der bruger det, viser det nye.");
    }),
    btn("Beskrivelse…", async () => {
      close();
      const alt = await altDialog(id, t.alt, "");
      if (alt === null) return;
      peWrite((L) => {
        const want = `](asset:${id})`;
        let n = 0;
        // The k-th use of this picture in the text.
        const nth = all.slice(0, k).filter((im, j) => targets[j] && targets[j].target === t.target).length;
        for (let i = 0; i < L.length; i++) {
          L[i] = L[i].replace(/!\[((?:\\.|[^\]\\])*)\]\(asset:([a-z0-9][a-z0-9._-]*)\)/g, (m, a, x) => (x === id && n++ === nth ? `![${escAlt(alt)}](asset:${id})` : m));
        }
      });
    }),
    btn("Fjern", () => {
      close();
      peWrite((L) => {
        let n = 0;
        const nth = all.slice(0, k).filter((im, j) => targets[j] && targets[j].target === t.target).length;
        for (let i = 0; i < L.length; i++) {
          L[i] = L[i].replace(/!\[((?:\\.|[^\]\\])*)\]\(asset:([a-z0-9][a-z0-9._-]*)\)/g, (m, a, x) => (x === id && n++ === nth ? "" : m));
        }
      });
    }),
    h("span", { class: "pe-sp" }),
    btn("Luk", close, "primary"));
  el.append(bar);
  const box = { el, commit: () => el.remove() };
  peBox = box;
  pageEl.append(el);
  bar.querySelector("button").focus();
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}

// The table buttons of the cell editor. Each changes the lines and returns
// the cell to open next ({line, col}, 0-based body line) or null.
const TICONS = {
  rowAbove: '<rect x="4" y="11" width="16" height="9" rx="1"/><path d="M4 15.5h16M12 3v6M9 6h6"/>',
  rowBelow: '<rect x="4" y="4" width="16" height="9" rx="1"/><path d="M4 8.5h16M12 15v6M9 18h6"/>',
  colLeft: '<rect x="11" y="4" width="9" height="16" rx="1"/><path d="M15.5 4v16M3 12h6M6 9v6"/>',
  colRight: '<rect x="4" y="4" width="9" height="16" rx="1"/><path d="M8.5 4v16M15 12h6M18 9v6"/>',
  rowDel: '<rect x="4" y="4" width="16" height="9" rx="1"/><path d="M4 8.5h16M9.5 16.5l5 5M14.5 16.5l-5 5"/>',
  colDel: '<rect x="4" y="4" width="9" height="16" rx="1"/><path d="M8.5 4v16M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
};
const TABLE_OPS = {
  rowAbove(L, u) { const t = TB.find(L, u.bs); if (!t) return null; return { line: TB.addRow(L, t, u.bs, false), col: u.col }; },
  rowBelow(L, u) { const t = TB.find(L, u.bs); if (!t) return null; return { line: TB.addRow(L, t, u.bs, true), col: u.col }; },
  colLeft(L, u) { const t = TB.find(L, u.bs); if (!t) return null; TB.addColumn(L, t, u.col, false); return { line: u.bs + (t.columns.length ? 1 : 0), col: u.col }; },
  colRight(L, u) { const t = TB.find(L, u.bs); if (!t) return null; TB.addColumn(L, t, u.col, true); return { line: u.bs + (t.columns.length ? 1 : 0), col: u.col + 1 }; },
  rowDel(L, u) {
    const t = TB.find(L, u.bs); if (!t) return null;
    if (!TB.removeRow(L, t, u.bs)) { toast("Overskriftsrækken kan ikke slettes. Slet hele tabellen i Markdown."); return null; }
    return null;
  },
  colDel(L, u) {
    const t = TB.find(L, u.bs); if (!t) return null;
    if (!TB.removeColumn(L, t, u.col)) { toast("Tabellen skal have mindst én kolonne."); return null; }
    return null;
  },
};
/** Opens the cell editor on body line `line`, column `col`, after a new layout. */
function peOpenCell(line, col) {
  const m = peMap();
  const u = m && m.find((x) => x.type === "cell" && x.bs === line && x.col === col);
  if (!u || !u.boxes.length) return;
  const pg = document.querySelector(`#pages .pmdv-page[data-index="${u.boxes[0].page}"]`);
  if (pg) { peOpen(u, pg); pg.scrollIntoView({ block: "nearest" }); }
}

// ---------------------------------------------------------------- menus on the pages
// Right-click (or press and hold on a touch screen) anywhere on a page: a menu
// with what can be done just there.
let ctxEl = null;
function closeMenu() { if (ctxEl) { ctxEl.remove(); ctxEl = null; removeEventListener("pointerdown", outsideMenu, true); } }
function outsideMenu(e) { if (ctxEl && !ctxEl.contains(e.target)) closeMenu(); }
/** items: [{label, run, icon, on, danger, disabled}] | "-" | {header}. */
function showMenu(x, y, items) {
  closeMenu();
  if (live && live.role === "read") { toast("Du har kun læseadgang."); return; }
  peClose(true);
  const menu = h("div", { class: "menu ctxmenu", role: "menu", tabindex: "-1" });
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { if (menu.lastChild && menu.lastChild.nodeName !== "HR") menu.append(h("hr")); continue; }
    if (it.header) { menu.append(h("div", { class: "ctx-head" }, it.header)); continue; }
    menu.append(h("button", { type: "button", role: "menuitem", class: (it.danger ? "danger " : "") + (it.on ? "on" : ""), disabled: !!it.disabled,
      onclick: () => { closeMenu(); it.run(); } },
      it.icon ? svgIcon(it.icon, "ic-wrap") : h("span", { class: "ic-wrap" }, it.on ? "✓" : ""), h("span", {}, it.label)));
  }
  while (menu.lastChild && menu.lastChild.nodeName === "HR") menu.lastChild.remove();
  document.body.append(menu);
  ctxEl = menu;
  if (narrow()) menu.classList.add("sheet");
  else {
    const w = menu.offsetWidth, hh = menu.offsetHeight;
    menu.style.left = Math.max(6, Math.min(innerWidth - w - 6, x)) + "px";
    menu.style.top = Math.max(6, Math.min(innerHeight - hh - 6, y)) + "px";
  }
  setTimeout(() => addEventListener("pointerdown", outsideMenu, true), 0);
  const list = () => [...menu.querySelectorAll("[role=menuitem]:not([disabled])")];
  menu.addEventListener("keydown", (e) => {
    const l = list(), i = l.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); closeMenu(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); l[(i + 1) % l.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); l[(i - 1 + l.length) % l.length].focus(); }
  });
  (list()[0] || menu).focus({ preventScroll: true });
}

// The top-level blocks of the text: paragraphs, lists, tables and ::: blocks.
function chunks(L) {
  const out = [];
  let i = 0;
  while (i < L.length) {
    if (!L[i].trim()) { i++; continue; }
    const s = i;
    const fence = L[i].match(/^\s*(:{3,})\s*\S/);
    if (fence) {
      const n = fence[1].length;
      i++;
      while (i < L.length && !new RegExp(`^\\s*:{${n}}\\s*$`).test(L[i])) i++;
      out.push({ s, e: Math.min(i, L.length - 1) });
      i++;
      continue;
    }
    while (i + 1 < L.length && L[i + 1].trim() && !/^\s*:{3,}/.test(L[i + 1])) i++;
    out.push({ s, e: i });
    i++;
  }
  return out;
}
const chunkAt = (L, line) => chunks(L).find((c) => c.s <= line && line <= c.e) || { s: line, e: line };

// Moving, copying and removing: list items one at a time, everything else as the block it is in.
function unitRange(L, u) {
  if (u.ctx && u.ctx.list) return { s: u.bs, e: u.be, item: true };
  return chunkAt(L, u.bs);
}
function moveUnit(u, dir) {
  peWrite((L) => {
    const r = unitRange(L, u);
    if (r.item) {
      const items = (peUnits || []).filter((x) => x.ctx && x.ctx.list).sort((a, b) => a.bs - b.bs);
      const i = items.findIndex((x) => x.bs === u.bs);
      const o = items[i + dir];
      if (!o || (dir < 0 ? o.be + 1 !== u.bs : u.be + 1 !== o.bs)) return toast(dir < 0 ? "Punktet står allerede øverst." : "Punktet står allerede nederst.");
      const [a, b] = dir < 0 ? [o, u] : [u, o];
      const A = L.slice(a.bs, a.be + 1), B = L.slice(b.bs, b.be + 1);
      L.splice(a.bs, b.be - a.bs + 1, ...B, ...A);
      return;
    }
    const all = chunks(L), i = all.findIndex((c) => c.s === r.s);
    const o = all[i + dir];
    if (!o) return toast(dir < 0 ? "Blokken står allerede øverst." : "Blokken står allerede nederst.");
    const [a, b] = dir < 0 ? [o, all[i]] : [all[i], o];
    const A = L.slice(a.s, a.e + 1), B = L.slice(b.s, b.e + 1);
    L.splice(a.s, b.e - a.s + 1, ...B, "", ...A);
  });
}
function duplicateUnit(u) {
  peWrite((L) => {
    const r = unitRange(L, u);
    const copy = L.slice(r.s, r.e + 1);
    L.splice(r.e + 1, 0, ...(r.item ? [] : [""]), ...copy);
  });
}
function deleteUnit(u) {
  peWrite((L) => { const r = unitRange(L, u); L.splice(r.s, r.e - r.s + 1); });
  toast("Slettet. ⌘Z fortryder i teksten.");
}
// A paragraph, heading, list item or quote made into another of them.
function convertUnit(u, to) {
  peWrite((L) => {
    const lines = L.slice(u.bs, u.be + 1);
    const content = lines.map((l, i) => (i ? l.replace(/^\s*(>\s?)*\s*/, "") : l.slice(PE.prefixOf(l).length)));
    const indent = (PE.prefixOf(lines[0]).match(/^\s*/) || [""])[0];
    let out;
    if (to.startsWith("h")) out = ["#".repeat(Number(to[1])) + " " + content.map((c) => c.replace(/\\$/, "")).join(" ")];
    else if (to === "ul" || to === "ol") out = content.map((c, i) => (i ? "  " : (to === "ul" ? "- " : "1. ")) + c);
    else if (to === "quote") out = content.map((c) => "> " + c);
    else out = content;
    if (to === "ul" || to === "ol") out = out.map((l) => indent + l);
    // Out of a list, or into one: blank lines keep it apart from what is around it.
    const wasList = u.ctx && u.ctx.list, isList = to === "ul" || to === "ol";
    if (wasList !== isList) {
      if (u.be + 1 < L.length && L[u.be + 1].trim()) out.push("");
      if (u.bs > 0 && L[u.bs - 1].trim()) out.unshift("");
    }
    L.splice(u.bs, u.be - u.bs + 1, ...out);
  });
}
function unitKind(u) {
  if (u.type === "heading") return "h" + u.level;
  if (u.ctx && u.ctx.list) return u.ctx.list;
  if (/^\s*>/.test(S.body.split("\n")[u.bs] || "")) return "quote";
  return "p";
}

// Blocks with content, from blocks.js.
function addBlockCss(css) {
  if (!css) return;
  const look = Look.parse(S.style);
  const rest = Look.strip(S.style);
  const add = css.split("\n").filter((r) => !rest.includes(r.trim()));
  if (!add.length) return;
  const next = (rest ? rest.replace(/\s*$/, "\n") : "") + add.join("\n");
  S.style = look ? Look.apply(next, look, S.meta) : next + "\n";
  quiet = true; setEditor(styleEd, S.style); quiet = false;
}
function insertBlock(def, at) {
  for (const a of def.assets || []) if (!hasAsset(a.id)) S.assets.push(a);
  addBlockCss(def.css);
  const md = typeof def.md === "function" ? def.md() : def.md;
  if (at == null) { insertText(md, true); changed(); return; }
  peWrite((L) => L.splice(at, 0, ...(at > 0 && (L[at - 1] || "").trim() ? [""] : []), ...md.split("\n"), ...((L[at] || "").trim() ? [""] : [])));
}
async function chooseBlock(at) {
  if (live && live.role === "read") return toast("Du har kun læseadgang.");
  const list = blocks();
  const wrap = h("div", { class: "blk" });
  let chosen = null;
  const dlg = modal(h("div", {}, h("h2", { style: "margin-top:0" }, "Indsæt blok"), wrap), [["Annuller", "cancel"]]);
  const groups = [...new Set(list.map((b) => b.group))];
  for (const g of groups) {
    const grid = h("div", { class: "blk-grid" });
    wrap.append(h("h3", {}, g), grid);
    for (const b of list.filter((x) => x.group === g)) {
      const thumb = h("div", { class: "blk-thumb" });
      grid.append(h("button", { type: "button", class: "blk-card", onclick: () => { chosen = b; document.querySelector("dialog.modal").close("ok"); } },
        thumb, h("b", {}, b.name), h("small", {}, b.desc)));
      setTimeout(() => {
        // The block alone on a page, in this document's look.
        const saved = { body: S.body, style: S.style, assets: S.assets, tocMap: S.tocMap };
        try {
          S.body = typeof b.md === "function" ? b.md() : b.md;
          S.assets = [...S.assets, ...(b.assets || []).filter((a) => !hasAsset(a.id))];
          const look = Look.parse(S.style);
          if (b.css) S.style = look ? Look.apply(Look.strip(S.style) + "\n" + b.css, look, S.meta) : S.style + "\n" + b.css;
          const info = pmdThumb.open(assemble({ hyphenate: false }));
          if (info.valid) {
            thumb.innerHTML = pmdThumb.page(0);
            // Only the top of the page, without most of the margin: the block itself.
            const svg = thumb.querySelector("svg"), m = (Number(lookSettings().margin) || 25) * 72 / 25.4;
            if (svg) { svg.setAttribute("viewBox", `${m / 2} ${m * 0.6} ${info.width - m} ${(info.width - m) * 110 / 210}`); svg.removeAttribute("width"); svg.removeAttribute("height"); }
          }
        } catch (e) { console.warn(e); }
        Object.assign(S, saved);
      }, 0);
    }
  }
  if ((await dlg) !== "ok" || !chosen) return;
  insertBlock(chosen, at);
}

/** What the menu offers at a point on a page. */
function menuAt(e, pageEl) {
  const list = peMap() || [];
  const r = pageEl.getBoundingClientRect(), s = r.width / peRendered.info.width;
  const pi = Number(pageEl.dataset.index), x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
  const items = [];
  const img = [...pageEl.querySelectorAll("svg image")].find((im) => { const b = im.getBoundingClientRect(); return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; });
  const mPt = (Number(lookSettings().margin) || 20) * 72 / 25.4;
  const i = PE.hit(list, pi, x, y);
  const u = i !== null ? list[i] : null;
  const L = S.body.split("\n");
  const after = u ? unitRange(L, u).e + 1 : L.length;
  const insertItems = [
    "-", { header: "Indsæt efter" },
    { label: "Afsnit", icon: '<path d="M6 7h12M6 11h12M6 15h8"/>', run: () => insertParagraphAfter(u, pageEl, after) },
    { label: "Blok…", icon: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 10h8M8 14h5"/>', run: () => chooseBlock(after) },
    { label: "Billede…", icon: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>', run: () => insertImageAt(after) },
    { label: "Tabel", icon: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 10h17M3.5 14.5h17M10 5v14"/>', run: () => insertBlock(blocks().find((b) => b.id === "table"), after) },
  ];
  if (img && !(u && u.type === "cell" && !u.text)) {
    items.push({ header: "Billede" },
      { label: "Skift billede, beskrivelse …", run: () => peImage(img, pageEl) });
  }
  if (!u && (y < mPt * 0.9 || y > peRendered.info.height - mPt * 0.9)) {
    items.push({ header: y < mPt ? "Sidehoved" : "Sidefod" },
      { label: "Sidehoved, sidefod og sidetal…", run: openCustom });
    return items;
  }
  if (!u) {
    items.push({ header: "Siden" },
      { label: "Skriv et nyt afsnit", run: () => insertParagraphAfter(null, pageEl, L.length, y) },
      { label: "Indsæt blok…", run: () => chooseBlock(L.length) },
      { label: "Indsæt billede…", run: () => insertImageAt(L.length) },
      "-", { label: "Tilpas udseendet…", run: openCustom });
    return items;
  }
  if (u.type === "cell") {
    const t = TB.find(L, u.bs);
    const a = t ? TB.alignOf(L, t, u.col) : "start";
    const op = (name) => () => { peWrite((LL) => { const target = TABLE_OPS[name](LL, u); if (target) requestAnimationFrame(() => peOpenCell(target.line, target.col)); }); };
    const align = (v) => () => peWrite((LL) => { const tt = TB.find(LL, u.bs); if (tt) TB.setAlign(LL, tt, u.col, v); });
    items.push({ header: `Tabel · række ${u.row + 1}, kolonne ${u.col + 1}` },
      { label: "Ret cellen", run: () => peOpen(u, pageEl) },
      "-",
      { label: "Ny række over", icon: TICONS.rowAbove, run: op("rowAbove") },
      { label: "Ny række under", icon: TICONS.rowBelow, run: op("rowBelow") },
      { label: "Ny kolonne til venstre", icon: TICONS.colLeft, run: op("colLeft") },
      { label: "Ny kolonne til højre", icon: TICONS.colRight, run: op("colRight") },
      "-", { header: "Kolonnen" },
      { label: "Venstrestillet", icon: '<path d="M5 7h14M5 11h9M5 15h14M5 19h9"/>', on: a === "start", run: align("start") },
      { label: "Centreret", icon: '<path d="M5 7h14M7.5 11h9M5 15h14M7.5 19h9"/>', on: a === "center", run: align("center") },
      { label: "Højrestillet", icon: '<path d="M5 7h14M10 11h9M5 15h14M10 19h9"/>', on: a === "end", run: align("end") },
      "-",
      { label: "Slet rækken", icon: TICONS.rowDel, run: op("rowDel"), disabled: u.head },
      { label: "Slet kolonnen", icon: TICONS.colDel, run: op("colDel") },
      { label: "Slet hele tabellen", danger: true, run: () => peWrite((LL) => { const c = chunkAt(LL, u.bs); LL.splice(c.s, c.e - c.s + 1); }) },
      ...insertItems);
    return items;
  }
  const kind = unitKind(u);
  const name = { p: "Afsnit", h1: "Overskrift 1", h2: "Overskrift 2", h3: "Overskrift 3", h4: "Overskrift 4", ul: "Punkt", ol: "Nummereret punkt", quote: "Citat" }[kind] || "Tekst";
  items.push({ header: name },
    { label: "Ret teksten", run: () => peOpen(u, pageEl) });
  if (u.kind === "rich") {
    items.push("-", { header: "Lav om til" },
      ...[["p", "Afsnit"], ["h1", "Overskrift 1"], ["h2", "Overskrift 2"], ["h3", "Overskrift 3"], ["ul", "Punktliste"], ["ol", "Nummereret liste"], ["quote", "Citat"]]
        .map(([k, label]) => ({ label, on: kind === k, run: () => convertUnit(u, k) })));
  }
  items.push("-",
    { label: "Flyt op", icon: '<path d="M12 19V5M6 11l6-6 6 6"/>', run: () => moveUnit(u, -1) },
    { label: "Flyt ned", icon: '<path d="M12 5v14M6 13l6 6 6-6"/>', run: () => moveUnit(u, 1) },
    { label: "Dupliker", icon: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>', run: () => duplicateUnit(u) },
    { label: "Slet", danger: true, icon: '<path d="M5 7h14M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>', run: () => deleteUnit(u) },
    ...insertItems,
    "-", { label: "Vis som Markdown", run: () => peOpen(u, pageEl, { raw: true }) });
  return items;
}
function insertParagraphAfter(u, pageEl, at, yPt) {
  const look = lookSettings();
  const size = Number(look.fontSize) || 11;
  const b = u && u.boxes[u.boxes.length - 1];
  const y0 = b ? b.y1 + size * 0.8 : yPt || 80;
  const pg = b ? document.querySelector(`#pages .pmdv-page[data-index="${b.page}"]`) || pageEl : pageEl;
  peOpen(null, pg, { html: "", insertAt: at, at: { page: Number(pg.dataset.index), x0: 0, y0, x1: 0, y1: y0 + size, size } });
}
async function insertImageAt(at) {
  const [f] = await pickFiles({ accept: "image/png,image/jpeg,image/svg+xml", multiple: false });
  if (!f) return;
  const data = await readImage(f);
  if (!data) return;
  const id = uniqueId(f.name.replace(/\.[^.]+$/, ""));
  S.assets.push({ id, ...data });
  const alt = await altDialog(id, "", "");
  if (alt === null) { S.assets = S.assets.filter((a) => a.id !== id); return; }
  peWrite((L) => L.splice(at, 0, ...(at > 0 && (L[at - 1] || "").trim() ? [""] : []), `![${escAlt(alt)}](asset:${id})`, ...((L[at] || "").trim() ? [""] : [])));
}
function openMenuAt(e, pageEl) {
  if ($("#preview").classList.contains("stale")) { toast("Ret fejlen i teksten først."); return; }
  if (!peMap()) return;
  showMenu(e.clientX, e.clientY, menuAt(e, pageEl));
}

function peInit() {
  const pages = $("#pages");
  let down = null;
  pages.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY };
    if (peBox && !peBox.el.contains(e.target)) { peClose(true); down = null; }
  }, true);
  // A tap on a touch screen is handled at touchend, and its default (the
  // mouse events and click the browser makes from it) cancelled: iOS sends no
  // click for a tap on plain text, and its own tap would put the caret in the
  // text under the editor instead of in the editor.
  let tapped = 0;
  pages.addEventListener("touchend", (e) => {
    const t = e.changedTouches[0];
    if (!t || e.touches.length) return;
    if (tap({ clientX: t.clientX, clientY: t.clientY, target: e.target })) { e.preventDefault(); tapped = Date.now(); }
  }, { passive: false });
  pages.addEventListener("click", (e) => {
    if (Date.now() - tapped < 800) return;
    tap(e);
  });
  // The menu: right-click, or press and hold on a touch screen.
  pages.addEventListener("contextmenu", (e) => {
    const pageEl = e.target.closest(".pmdv-page");
    if (!pageEl || e.target.closest("input, textarea, .pe-box")) return;
    e.preventDefault();
    openMenuAt(e, pageEl);
  });
  // On a touch screen: tap with two fingers for the menu. Pressing and
  // holding is left to the system, which selects text to copy.
  let two = null, touchStart = 0;
  pages.addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) { touchStart = Date.now(); two = null; return; }
    if (e.touches.length !== 2) { two = null; return; }
    const [a, b] = e.touches;
    two = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, t: Date.now(), target: e.target, moved: false, used: false };
  }, { passive: true });
  pages.addEventListener("touchmove", (e) => {
    if (!two || e.touches.length !== 2) return;
    const [a, b] = e.touches;
    if (Math.hypot((a.clientX + b.clientX) / 2 - two.x, (a.clientY + b.clientY) / 2 - two.y) > 12) two.moved = true;
  }, { passive: true });
  pages.addEventListener("touchend", (e) => {
    if (!two) {
      // A long press is the system's (selecting text), not a tap.
      if (Date.now() - touchStart > 450) { e.stopImmediatePropagation(); tapped = Date.now(); }
      return;
    }
    e.stopImmediatePropagation();
    tapped = Date.now();
    if (e.cancelable) e.preventDefault();
    if (!two.used && !two.moved && Date.now() - two.t < 600) {
      two.used = true;
      const pageEl = two.target.closest && two.target.closest(".pmdv-page");
      if (pageEl) openMenuAt({ clientX: two.x, clientY: two.y, target: two.target }, pageEl);
    }
    if (!e.touches.length) two = null;
  }, { capture: true, passive: false });
  function tap(e) {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return false;
    if (e.target.closest("a, input, select, textarea, button, .pe-box, .pmdv-bar, .pmdv-field, .pmdv-link")) return false;
    if (String(getSelection()).trim()) return false;
    const pageEl = e.target.closest(".pmdv-page");
    if (!pageEl) return false;
    if ($("#preview").classList.contains("stale")) { toast("Ret fejlen i teksten først. Siderne viser den seneste gyldige version."); return true; }
    const list = peMap();
    if (!list) return false;
    const r = pageEl.getBoundingClientRect(), s = r.width / peRendered.info.width;
    const pi = Number(pageEl.dataset.index), x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
    // A picture: change it, its description, or remove it.
    const img = [...pageEl.querySelectorAll("svg image")].find((im) => {
      const b = im.getBoundingClientRect();
      return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
    });
    if (img) { peImage(img, pageEl); return true; }
    const i = PE.hit(list, pi, x, y);
    if (i !== null) { peOpen(list[i], pageEl); return true; }
    // In the top or bottom margin: the running header and footer, set in Tilpas.
    const mPt = (Number(lookSettings().margin) || 20) * 72 / 25.4;
    if (y < mPt * 0.9 || y > peRendered.info.height - mPt * 0.9) {
      toast("Sidehoved, sidefod og sidetal vælges under Tilpas.");
      openCustom();
      return true;
    }
    // Under the last text: write more.
    const last = list[list.length - 1];
    const lb = last && last.boxes[last.boxes.length - 1];
    if (!last || (lb && pi === lb.page && y > lb.y1) || (lb && pi > lb.page)) {
      const look = lookSettings();
      const size = Number(look.fontSize) || 11;
      const y0 = lb && pi === lb.page ? lb.y1 + size * 0.8 : Math.max(y - size, 60);
      peOpen(null, pageEl, { html: "", insertAt: S.body.split("\n").length, at: { page: pi, x0: 0, y0, x1: 0, y1: y0 + size, size } });
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------- live editing with others
let live = null, liveKeys = null, liveApplying = false, liveBound = false, liveTimer = null;
function liveMe() {
  let name = null, color = null;
  try { name = localStorage.getItem("pmd.liveName"); color = localStorage.getItem("pmd.liveColor"); } catch {}
  if (!name || localStorage.getItem("pmd.liveNameV") !== "3") {
    name = randomName();
    try { localStorage.setItem("pmd.liveName", name); localStorage.setItem("pmd.liveNameV", "3"); } catch {}
  }
  if (!color) { color = randomColor(); try { localStorage.setItem("pmd.liveColor", color); } catch {} }
  return { name, color };
}
const isFont = (a) => /^font\//.test(a.type) || FONTS[a.id];
function liveLocal() {
  return { style: S.style, meta: S.meta, form: S.form, assets: S.assets.filter((a) => !isFont(a)) };
}
function liveRemote(parts) {
  liveApplying = true;
  try {
    if (parts.all) {
      S.style = live.style.toString();
      try { S.meta = JSON.parse(live.values.get("meta") || "[]"); } catch {}
      try { S.form = JSON.parse(live.values.get("form") || "[]"); } catch {}
      S.assets = [...S.assets.filter(isFont), ...live.assetList()];
      if (!liveBound) {
        // The text from the room into the editor, then tied to it.
        quiet = true; setEditor(bodyEd, live.body.toString()); quiet = false;
        S.body = live.body.toString();
        liveBind();
      }
    }
    if (parts.style != null) S.style = parts.style;
    if (parts.meta) S.meta = parts.meta;
    if (parts.form) S.form = parts.form;
    if (parts.assets) S.assets = [...S.assets.filter(isFont), ...parts.assets];
    quiet = true; setEditor(styleEd, S.style); quiet = false;
    // Fonts are not sent: the built-in ones the style names are taken from here.
    for (const m of S.style.matchAll(/url\(asset:([a-z0-9-]+)\)/g)) {
      if (FONTS[m[1]] && !hasAsset(m[1])) S.assets.push({ id: m[1], type: "font/ttf", encoding: "base64", lines: b64Lines(fontBytes[Fonts.fileOf(m[1], usesLGC())]) });
    }
    fixFonts();
    updateTitle();
    refresh();
  } finally { liveApplying = false; }
}
function liveBind() {
  liveBound = true;
  const undo = new Y.UndoManager(live.body);
  bodyEd.dispatch({ effects: collabC.reconfigure([
    yCollab(live.body, live.awareness, { undoManager: undo }),
    Prec.highest(keymap.of(yUndoManagerKeymap)),
    // Not where someone else is writing.
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged || !live || !(tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("paste") || tr.isUserEvent("move"))) return tr;
      const locks = live.locks();
      if (!locks.length) return tr;
      let hit = null;
      tr.changes.iterChangedRanges((fromA, toA) => {
        const a = tr.startState.doc.lineAt(fromA).number - 1, b = tr.startState.doc.lineAt(toA).number - 1;
        hit = hit || locks.find((l) => a <= l.to && b >= l.from);
      });
      if (hit) { toast(`${hit.name} skriver her lige nu.`); return []; }
      return tr;
    }),
  ]) });
}
function liveStatus(s) {
  const b = $("#btn-live");
  b.hidden = !live;
  b.classList.toggle("offline", s === "offline" || s === "connecting");
  if (s && s.startsWith("error")) { toast(s.slice(7)); stopLive(); }
  if (s === "live" && live && live.role === "read") liveReadOnly(true);
  livePeople();
}
function liveReadOnly(on) {
  document.body.classList.toggle("readonly", on);
  bodyEd.dispatch({ effects: roBody.reconfigure(on ? EditorState.readOnly.of(true) : []) });
  styleEd.dispatch({ effects: roStyle.reconfigure(on ? EditorState.readOnly.of(true) : []) });
}
function livePeople() {
  const b = $("#btn-live");
  if (!live) return;
  const me = liveMe();
  const all = [{ name: me.name, color: me.color }, ...live.others()];
  const dots = b.querySelector(".dots");
  dots.replaceChildren(...all.slice(0, 4).map((p) => h("i", { style: `background:${p.color}`, title: p.name }, p.name.slice(0, 1))));
  b.title = (live.role === "read" ? "Kun læseadgang · " : "") + all.map((p) => p.name).join(", ");
  b.querySelector(".tl").textContent = all.length > 1 ? `${all.length} her` : "Live";
  drawPresence();
}
// The others on the pages: one frame with their name around what they are
// writing in, or a thin line by the paragraph where their cursor is.
function drawPresence() {
  for (const el of document.querySelectorAll(".pe-remote")) el.remove();
  if (!live || !peRendered) return;
  const list = peMap() || [];
  const info = peRendered.info;
  const mark = (units, p, cls) => {
    const pages = new Map();
    for (const u of units) for (const b of u.boxes) {
      const r = pages.get(b.page) || { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      r.x0 = Math.min(r.x0, b.x0); r.y0 = Math.min(r.y0, b.y0); r.x1 = Math.max(r.x1, b.x1); r.y1 = Math.max(r.y1, b.y1);
      pages.set(b.page, r);
    }
    let first = true;
    for (const [page, b] of [...pages].sort((a, c) => a[0] - c[0])) {
      const pg = document.querySelector(`#pages .pmdv-page[data-index="${page}"]`);
      if (!pg) continue;
      const s = pg.clientWidth / info.width;
      pg.append(h("div", { class: "pe-remote " + cls, style: `--c:${p.color};left:${b.x0 * s - 6}px;top:${b.y0 * s - 4}px;width:${(b.x1 - b.x0) * s + 12}px;height:${(b.y1 - b.y0) * s + 8}px` },
        first ? h("span", {}, p.name) : null));
      first = false;
    }
  };
  const busy = new Set();
  for (const l of live.locks()) {
    const units = list.filter((u) => u.bs <= l.to && u.be >= l.from);
    if (units.length) { mark(units, l, "lock"); busy.add(l.name); }
  }
  for (const c of live.cursors()) {
    if (busy.has(c.name)) continue;
    const u = list.find((x) => x.bs <= c.line && x.be >= c.line);
    if (u) { mark([u], c, "here"); busy.add(c.name); }
  }
}
function liveLockedBy(u) {
  if (!live || !u) return null;
  return live.locks().find((l) => u.bs <= l.to && u.be >= l.from) || null;
}
function liveTyping() {
  if (!live || live.role !== "write") return;
  // The paragraph the cursor is in: its lines up to a blank line or a ::: line.
  const L = S.body.split("\n");
  const line = bodyEd.state.doc.lineAt(bodyEd.state.selection.main.head).number - 1;
  const inside = (i) => i >= 0 && i < L.length && L[i].trim() && !/^\s*:{2,}/.test(L[i]);
  let a = line, b = line;
  if (inside(line)) { while (inside(a - 1)) a--; while (inside(b + 1)) b++; }
  live.lock(a, b);
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => live && live.lock(null), 20000);
}

async function startLive() {
  if (live) return liveDialog();
  liveKeys = await newKeys();
  live = new Live(liveKeys, { local: liveLocal, remote: liveRemote, status: liveStatus, peers: livePeople }, liveMe());
  await live.start({ body: S.body, ...liveLocal() });
  liveBind();
  if (!HOST) window.history.replaceState(null, "", "#" + liveLinks(liveKeys).edit.split("#")[1]);
  setTimeout(liveDialog, 250);
}
async function joinLive(link, ask = true) {
  const keys = await parseLink(link);
  if (!keys) return toast("Linket kan ikke bruges. Det skal være et live-link fra PMD Studio.");
  if (ask && !(await confirmDiscard())) return;
  stopLive(true);
  resetState();
  S.name = "Live.pmd";
  liveKeys = keys;
  liveBound = false;
  live = new Live(keys, { local: liveLocal, remote: liveRemote, status: liveStatus, peers: livePeople }, liveMe());
  await live.start(null);
  if (!HOST) window.history.replaceState(null, "", location.pathname + location.search + "#" + link.replace(/^[^#]*#/, ""));
}
function stopLive(silent) {
  if (!live) return;
  live.stop();
  live = null; liveBound = false;
  bodyEd.dispatch({ effects: collabC.reconfigure([]) });
  liveReadOnly(false);
  $("#btn-live").hidden = true;
  drawPresence();
  if (!HOST && /rediger=|laes=/.test(location.hash)) window.history.replaceState(null, "", location.pathname + location.search);
  if (!silent) toast("Du er ikke længere med i den live-deling. Dokumentet er stadig her.");
}
async function liveDialog() {
  const me = liveMe();
  const field = (label, value) => {
    const input = h("input", { value, readonly: true, class: "live-link", onfocus: (e) => e.target.select() });
    return h("div", { class: "live-row" }, h("label", {}, label), input,
      h("button", { type: "button", onclick: async (e) => {
        try { await navigator.clipboard.writeText(value); e.target.textContent = "Kopieret"; } catch { input.select(); document.execCommand("copy"); e.target.textContent = "Kopieret"; }
      } }, "Kopiér"));
  };
  const name = h("input", { value: me.name, "aria-label": "Dit navn", maxlength: 40 });
  const dot = h("button", { type: "button", class: "live-color", style: `background:${me.color}`, title: "Ny farve", onclick: () => {
    const c = randomColor(); dot.style.background = c; try { localStorage.setItem("pmd.liveColor", c); } catch {} live && live.setName(null, c); livePeople();
  } });
  const saveName = () => {
    const v = name.value.trim().replace(/\s+/g, "").slice(0, 40) || randomName();
    try { localStorage.setItem("pmd.liveName", v); localStorage.setItem("pmd.liveNameV", "3"); } catch {}
    if (live) live.setName(v);
    livePeople();
  };
  name.addEventListener("change", saveName);
  const dice = h("button", { type: "button", title: "Find på et nyt navn", onclick: () => { name.value = randomName(); saveName(); } }, "🎲");
  const kids = [h("h2", { style: "margin-top:0" }, "Del live")];
  if (!live) {
    kids.push(h("p", {}, "Andre med linket kan skrive med, og I kan se, hvor hinanden skriver."));
  } else {
    const l = liveLinks(liveKeys);
    if (l.edit) kids.push(field("Kan rette", l.edit));
    kids.push(field("Kan kun læse", l.read));
    kids.push(h("ul", { class: "live-list" }, [{ name: me.name, color: me.color, you: true }, ...live.others()].map((p) =>
      h("li", {}, h("i", { style: `background:${p.color}` }), p.name + (p.you ? " (dig)" : "")))));
  }
  kids.push(h("div", { class: "live-row" }, h("label", {}, "Dit navn"), dot, name, dice));
  const r = await modal(h("div", { class: "live" }, ...kids), live ? [["Stop deling her", "stop"], ["Luk", "ok", "primary"]] : [["Annuller", "cancel"], ["Start deling", "start", "primary"]]);
  saveName();
  if (r === "start") startLive();
  if (r === "stop") stopLive();
}
async function askJoin() {
  const link = await ask("Indsæt live-linket", "");
  if (link) joinLive(link.trim());
}

// ---------------------------------------------------------------- templates
async function chooseTemplate() {
  if (HOST && HOST.documentMode) {
    if (S.body.trim() && (await modal(h("p", {}, "Erstat indholdet i dette dokument med en skabelon?"), [["Annuller", "cancel"], ["Erstat", "ok", "danger"]])) !== "ok") return;
  } else if (!(await confirmDiscard())) return;
  const list = templates();
  const grid = h("div", { class: "tpl-grid" });
  let chosen = null;
  const dlg = modal(h("div", { class: "tpl" }, h("h2", { style: "margin-top:0" }, "Nyt dokument"), grid), [["Annuller", "cancel"]]);
  for (const t of list) {
    const thumb = h("div", { class: "tpl-thumb" });
    const card = h("button", { class: "tpl-card", type: "button", onclick: () => {
      chosen = t; const d = document.querySelector("dialog.modal"); d.close("ok");
    } }, thumb, h("b", {}, t.name), h("small", {}, t.desc));
    grid.append(card);
    // Draw the first page of each template.
    setTimeout(() => {
      try {
        const text = buildTemplate(t);
        const info = pmdThumb.open(text);
        if (info.valid) thumb.innerHTML = pmdThumb.page(0);
      } catch (e) { console.warn(e); }
    }, 0);
  }
  const r = await dlg;
  if (r !== "ok" || !chosen) return;
  applyTemplate(chosen);
}
function resetState() {
  Object.assign(S, { version: "0.1", meta: [], body: "", style: "", assets: [], layout: null, form: [], comments: null, signature: null, extra: [], handle: null, dirty: false });
}
function fillFromTemplate(t) {
  resetState();
  S.meta = t.meta.map((m) => [...m]);
  S.body = t.body;
  S.style = Look.apply(t.css || "", t.settings, S.meta);
  S.form = (t.form || []).map((m) => [...m]);
  S.assets = (t.assets || []).map((a) => ({ ...a, lines: [...a.lines] }));
  S.name = t.file;
  S.hyphenate = true;
  fixFonts();
}
function buildTemplate(t) {
  const saved = JSON.parse(JSON.stringify({ ...S, handle: null }));
  const handle = S.handle;
  fillFromTemplate(t);
  const text = assemble();
  Object.assign(S, saved, { handle });
  return text;
}
function applyTemplate(t) {
  const name = S.name;
  fillFromTemplate(t);
  if (HOST && HOST.documentMode) S.name = name; // the file keeps its own name
  S.dirty = false;
  quiet = true; setEditor(bodyEd, S.body); setEditor(styleEd, S.style); quiet = false;
  updateTitle(); render(); tab("body"); saveDraft();
  if (HOST && HOST.documentMode && HOST.change) HOST.change(assemble());
}

// ---------------------------------------------------------------- table of contents
function insertTOC() {
  if (TOC.find(S.body.split("\n"))) return toast("Dokumentet har allerede en indholdsfortegnelse. Den opdaterer sig selv.");
  insertText("::: indholdsfortegnelse\n:::", true);
  toast("Indholdsfortegnelsen viser overskrifter på niveau 2 og 3 og opdaterer sig selv.");
}

function recalc() {
  try {
    pmdCheck.open(assemble({ hyphenate: false }));
    const next = pmdCheck.recalculate();
    const doc = container.parse(next);
    S.body = container.section(doc, "body").lines.join("\n");
    quiet = true; setEditor(bodyEd, S.body); quiet = false;
    changed();
    toast("Formlerne er regnet igen.");
  } catch (e) { toast("Kunne ikke regne formlerne: " + e.message); }
}


// ---------------------------------------------------------------- alternative text
const escAlt = (t) => t.replace(/\s+/g, " ").trim().replace(/[\[\]\\]/g, "\\$&");
function assetBlob(id) {
  const a = S.assets.find((x) => x.id === id);
  if (!a) return null;
  if (a.encoding === "utf8") return new Blob([a.lines.join("\n")], { type: a.type });
  const bin = atob(a.lines.join(""));
  return new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: a.type });
}
/** The text around a line of the body, for Claude to understand what an image is for. */
function contextAround(n) {
  const lines = S.body.split("\n");
  const before = lines.slice(Math.max(0, n - 8), n - 1).join(" ");
  const after = lines.slice(n, n + 6).join(" ");
  const clean = (t) => t.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[#*`>|]/g, " ").replace(/\s+/g, " ").trim();
  return { before: clean(before).slice(-500), after: clean(after).slice(0, 400) };
}

/** Asks for an image's alternative text. Resolves with the text ("" = decorative) or null. */
function altDialog(id, current, context) {
  return new Promise((resolve) => {
    const blob = assetBlob(id);
    const url = blob ? URL.createObjectURL(blob) : "";
    const ta = h("textarea", { rows: 3, placeholder: "Fx: Søjlediagram, der viser at trivslen i 5. klasse steg fra 62 til 81 % i 2026." });
    ta.value = current || "";
    const count = h("small", { class: "count" });
    const advice = h("p", { class: "advice" });
    const deco = h("input", { type: "checkbox" });
    const update = () => {
      const t = ta.value.trim();
      count.textContent = `${t.length} tegn` + (t.length > 150 ? " · lidt langt" : "");
      const adv = deco.checked ? null : A11y.altAdvice(t);
      advice.textContent = adv && t ? adv.msg : "";
      ta.disabled = deco.checked;
    };
    ta.oninput = update;
    deco.onchange = update;
    const body = h("div", { class: "altdlg" },
      h("h2", { style: "margin-top:0" }, "Beskriv billedet"),
      url ? h("img", { src: url, alt: "", class: "altimg" }) : null,
      h("label", { class: "ask" }, h("span", {}, "Alternativ tekst – læses op for dem, der ikke kan se billedet"), ta),
      h("div", { class: "altrow" }, count),
      advice,
      h("label", { class: "check" }, deco, " Pyntebillede – indeholder intet, man går glip af, og skal ikke læses op"),
      h("details", { class: "hint" }, h("summary", {}, "Sådan skriver du en god beskrivelse"),
        h("ul", {},
          h("li", {}, "Skriv det, billedet fortæller – ikke alt, hvad der er på det. Spørg: hvorfor er billedet her?"),
          h("li", {}, "Hold det kort: en til to sætninger."),
          h("li", {}, "Start ikke med “Billede af”. Skærmlæseren siger selv, at det er et billede."),
          h("li", {}, "Tekst i billedet skal med, hvis den er vigtig."),
          h("li", {}, "Diagrammer: skriv konklusionen og de vigtigste tal. Står tallene i teksten eller en tabel, så henvis til den."),
          h("li", {}, "Logoer: skriv navnet, fx “Kirke Saaby Skoles logo”, eller marker som pynt, hvis navnet står lige ved siden af."),
          h("li", {}, "Pynt, der ikke betyder noget for forståelsen, markeres som pyntebillede."))));
    update();
    modal(body, [["Annuller", "cancel"], ["Gem beskrivelse", "ok", "primary"]]).then((r) => {
      if (url) URL.revokeObjectURL(url);
      if (r !== "ok") return resolve(null);
      resolve(deco.checked ? "" : ta.value.trim());
    });
    setTimeout(() => ta.focus(), 50);
  });
}

/** Opens the dialog for the image on an editor line and writes the new text. */
async function describeImageAt(lineNo, assetId) {
  const line = bodyEd.state.doc.line(Math.max(1, Math.min(lineNo, bodyEd.state.doc.lines)));
  const re = /!\[((?:\\.|[^\]\\])*)\]\(asset:([a-z0-9][a-z0-9._-]*)\)/g;
  let m, hit = null;
  while ((m = re.exec(line.text))) if (!assetId || m[2] === assetId) { hit = m; break; }
  if (!hit) return toast("Fandt ikke billedet på linjen.");
  const current = hit[1].replace(/\\(.)/g, "$1");
  const alt = await altDialog(hit[2], current, contextAround(lineNo));
  if (alt === null) return;
  const from = line.from + hit.index;
  bodyEd.dispatch({ changes: { from, to: from + hit[0].length, insert: `![${escAlt(alt)}](asset:${hit[2]})` } });
  clearTimeout(refreshTimer);
  render();
  if (!$("#tab-check").hidden) renderCheck();
}

// ---------------------------------------------------------------- check tab
function fileToEditorLine(fileLine) {
  const start = bodyStartLine();
  const map = S.tocMap || { at: -1, added: 0 };
  let idx = fileLine - start;
  if (idx < 0) return null;
  if (map.at >= 0) {
    if (idx > map.at && idx <= map.at + map.added) idx = map.at;
    else if (idx > map.at + map.added) idx -= map.added;
  }
  return idx + 1;
}
function renderCheck() {
  const box = $("#tab-check");
  box.innerHTML = "";
  const info = pmdCheck.open(assemble());
  if (!info.valid) { box.append(h("p", { class: "hint banner" }, "Ret først fejlene i dokumentet (se listen nederst), så kan det tjekkes.")); return; }
  const json = pmdCheck.json();
  let fields = [];
  try { fields = fieldsOf(json); } catch {}
  const look = Look.parse(S.style);
  const r = A11y.analyze(json, { meta: S.meta, accent: look ? look.accent : null, toEditorLine: fileToEditorLine, fields });
  const jump = (n) => {
    if (!n) return;
    tab("body");
    const line = bodyEd.state.doc.line(Math.max(1, Math.min(n, bodyEd.state.doc.lines)));
    bodyEd.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    bodyEd.focus();
  };
  const bad = r.checks.filter((c) => !c.ok).length;
  box.append(
    h("h2", {}, "Tilgængelighed"),
    h("p", { class: "summary " + (bad ? "warn" : "ok") }, bad ? `${bad} ${bad === 1 ? "ting" : "ting"} at se på` : "Alt, der kan tjekkes automatisk, er i orden."),
    h("p", { class: "hint" }, "PDF'en, der laves herfra, opfylder den tekniske standard PDF/UA. Tjekket her handler om det, kun du kan gøre godt: struktur, beskrivelser og sprog."));
  const list = h("ul", { class: "checks" });
  for (const c of r.checks) {
    const li = h("li", { class: c.ok ? "ok" : "no" }, h("span", { class: "mark", "aria-hidden": "true" }, c.ok ? "✓" : "!"),
      h("div", {}, h("b", {}, c.title), c.detail ? h("p", {}, c.detail) : null));
    if (c.items && c.items.length) {
      const ul = h("ul", { class: "items" });
      for (const it of c.items) {
        const row = h("li", { class: it.line ? "link" : "" }, h("span", { class: "where" }, it.line ? "Linje " + it.line : ""), h("span", {}, it.msg));
        if (it.line) row.onclick = () => jump(it.line);
        if (it.image) row.append(h("button", { class: "fix", onclick: (e) => { e.stopPropagation(); describeImageAt(it.line, it.image.target.replace(/^asset:/, "")); } }, it.image.alt ? "Ret beskrivelse" : "Beskriv"));
        ul.append(row);
      }
      li.lastChild.append(ul);
    }
    list.append(li);
  }
  box.append(list);

  // Reading order
  box.append(h("h2", {}, "Læserækkefølge"),
    h("p", { class: "hint" }, "Sådan møder en skærmlæser dokumentet: i samme rækkefølge som i fanen Tekst. Sidehoved, sidefod og sidetal springes over. Klik for at gå til stedet."));
  const ol = h("ol", { class: "order" });
  for (const o of r.order) {
    const li = h("li", { class: "link" + (o.skip ? " skip" : "") + (o.level ? " h" + o.level : "") },
      h("span", { class: "kind" }, o.kind), " ", h("span", { class: "txt" }, (o.text || "").slice(0, 110) + ((o.text || "").length > 110 ? "…" : "")));
    li.onclick = () => jump(o.line);
    ol.append(li);
  }
  box.append(ol);
}

// ---------------------------------------------------------------- inserting
function insertText(text, block = false) {
  tab("body");
  const sel = bodyEd.state.selection.main;
  let insert = text;
  if (block) {
    const doc = bodyEd.state.doc;
    const line = doc.lineAt(sel.from);
    const prev = line.number > 1 ? doc.line(line.number - 1).text.trim() : "";
    const before = line.text.trim() ? "\n\n" : prev ? "\n" : "";
    const next = line.number < doc.lines ? doc.line(line.number + 1).text.trim() : "";
    insert = before + text + "\n" + (next ? "\n" : "");
    bodyEd.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length } });
  } else {
    bodyEd.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length } });
  }
  bodyEd.focus();
}
function uniqueId(base) {
  let id = (base || "x").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa").replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "") || "x";
  let k = 2, out = id;
  while (hasAsset(out)) out = id + "-" + k++;
  return out;
}
/** A picture file as asset data: {type, encoding, lines}, or null. */
async function readImage(f) {
  const type = f.type || (/\.svg$/i.test(f.name) ? "image/svg+xml" : "");
  if (!["image/png", "image/jpeg", "image/svg+xml"].includes(type)) { toast("PMD kan kun indlejre PNG, JPEG og SVG."); return null; }
  const bytes = new Uint8Array(await f.arrayBuffer());
  let encoding = "base64", lines = [];
  const text = type === "image/svg+xml" ? new TextDecoder().decode(bytes) : null;
  if (text && !text.split("\n").some((l) => l.startsWith("%PMD:"))) {
    encoding = "utf8"; lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  } else {
    let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const b64 = btoa(bin); for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  }
  return { type, encoding, lines };
}
async function insertImage() {
  const files = await pickFiles({ accept: "image/png,image/jpeg,image/svg+xml", multiple: false });
  const f = files[0];
  if (!f) return;
  const data = await readImage(f);
  if (!data) return;
  const id = uniqueId(f.name.replace(/\.[^.]+$/, ""));
  S.assets.push({ id, ...data });
  const sel = bodyEd.state.selection.main;
  const line = bodyEd.state.doc.lineAt(sel.from);
  const alt = await altDialog(id, "", contextAround(line.number));
  if (alt === null) { S.assets = S.assets.filter((a) => a.id !== id); return; }
  insertText(`![${escAlt(alt)}](asset:${id})`, true);
  changed();
}
async function insertField(kind) {
  const label = await ask(kind === "field" ? "Spørgsmål eller ledetekst (fx 'Navn')" : kind === "check" ? "Tekst ved afkrydsningsfeltet" : "Spørgsmålet (fx 'Frokost')");
  if (label === null) return;
  const base = uniqueName(label);
  if (kind === "field") insertText(`${label}: :field{name=${base}}`, true);
  else if (kind === "check") insertText(`:check{name=${base}} ${label}`, true);
  else {
    const opts = await ask("Valgmuligheder, adskilt med komma", "Ja, Nej");
    if (!opts) return;
    const parts = opts.split(",").map((s) => s.trim()).filter(Boolean)
      .map((o) => `:choice{name=${base} value=${uniqueName(o, true)}} ${o}`);
    insertText(`${label}: ${parts.join(" ")}`, true);
  }
}
function uniqueName(label, plain = false) {
  let n = label.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "felt";
  if (!/^[a-z]/.test(n)) n = "f-" + n;
  if (plain) return n;
  let k = 2, out = n;
  while (new RegExp(`name=${out}[\\s}]`).test(S.body)) out = n + "-" + k++;
  return out;
}

// ---------------------------------------------------------------- menus
// A pop-up menu in the macOS manner: opens under its button, arrow keys move,
// Enter or a click chooses, Escape or a click outside closes.
function popupMenu(button, menu) {
  const items = () => [...menu.querySelectorAll('[role=menuitem]:not([disabled])')];
  const close = (focusButton) => {
    if (menu.hidden) return;
    menu.hidden = true; button.setAttribute("aria-expanded", "false"); button.classList.remove("open");
    if (button.dataset.tip) button.title = button.dataset.tip;
    removeEventListener("pointerdown", outside, true);
    if (focusButton) button.focus();
  };
  const outside = (e) => { if (!menu.contains(e.target) && !button.contains(e.target)) close(false); };
  const open = (first) => {
    for (const m of document.querySelectorAll(".menu")) if (m !== menu) m.hidden = true;
    menu.hidden = false; button.setAttribute("aria-expanded", "true"); button.classList.add("open");
    if (button.title) { button.dataset.tip = button.title; button.removeAttribute("title"); } // no tooltip over the menu
    const r = button.getBoundingClientRect(), w = menu.offsetWidth;
    menu.style.top = Math.round(r.bottom + 4) + "px";
    menu.style.left = Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))) + "px";
    addEventListener("pointerdown", outside, true);
    if (first) items()[0].focus(); else menu.focus();
  };
  menu.tabIndex = -1;
  button.addEventListener("click", () => (menu.hidden ? open(false) : close(false)));
  button.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); open(true); } });
  menu.addEventListener("click", (e) => { if (e.target.closest("[role=menuitem]")) close(false); });
  menu.addEventListener("keydown", (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === "Home") { e.preventDefault(); list[0].focus(); }
    else if (e.key === "End") { e.preventDefault(); list[list.length - 1].focus(); }
  });
  for (const it of items()) it.addEventListener("pointermove", () => it.focus());
  addEventListener("resize", () => close(false));
}

// Settings panels read like System Settings: the label rows under each
// heading sit together in one rounded group.
function groupRows(panel) {
  const loose = (n) => n.nodeType === 1 && (n.classList.contains("row") || n.classList.contains("check")) && !n.parentElement.classList.contains("group");
  for (const n of [...panel.children]) {
    if (!loose(n) || !n.isConnected || n.parentElement !== panel) continue;
    const g = h("div", { class: "group" });
    n.before(g);
    let cur = n;
    while (cur && loose(cur)) { const next = cur.nextElementSibling; g.append(cur); cur = next; }
  }
}
for (const p of document.querySelectorAll(".panel")) {
  new MutationObserver(() => groupRows(p)).observe(p, { childList: true });
}

// ---------------------------------------------------------------- dialogs
function modal(content, buttons) {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: "modal" });
    const form = h("form", { method: "dialog" }, content,
      h("div", { class: "buttons" }, buttons.map(([label, value, cls]) =>
        h("button", { value, class: cls || "" }, label))));
    dlg.append(form);
    document.body.append(dlg);
    dlg.addEventListener("close", () => { resolve(dlg.returnValue); dlg.remove(); });
    dlg.showModal();
  });
}
async function ask(question, value = "") {
  const input = h("input", { value, autofocus: true });
  const res = await modal(h("label", { class: "ask" }, h("span", {}, question), input), [["Annuller", "cancel"], ["OK", "ok", "primary"]]);
  return res === "ok" ? input.value.trim() : null;
}
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 4000);
}

// ---------------------------------------------------------------- files
// A native shell (the Windows/Linux app, or the iOS/macOS app) can provide
// window.PMDHost before this script runs. See host/README.md for the contract:
//   open() -> {name, text, ref} | null           (desktop: file dialog)
//   save({ref, name, text, as}) -> {ref, name} | null
//   export({name, data, mime}) -> saved name | null   (PDF, Word, CSV, .pmd copy)
//   openLink(url)                                    (open in the system browser)
//   documentMode: true -> the shell owns the file (iOS/macOS document apps):
//     it calls window.pmdHostLoad(text, name) and receives change(text).
const HOST = window.PMDHost || null;
const canFS = !HOST && "showOpenFilePicker" in window && (() => { try { return window.self === window.top; } catch { return false; } })();

function pickFiles({ accept = ".pmd", multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, multiple });
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

async function confirmDiscard() {
  if (!S.dirty) return true;
  const r = await modal(h("p", {}, `"${S.name}" har ændringer, der ikke er gemt.`), [["Annuller", "cancel"], ["Kassér", "discard", "danger"], ["Gem", "save", "primary"]]);
  if (r === "save") return save();
  return r === "discard";
}

async function openFile() {
  if (!(await confirmDiscard())) return;
  if (HOST && HOST.open) {
    try {
      const r = await HOST.open();
      if (r) { await openText(r.text, r.name, null); S.hostRef = r.ref || null; }
    } catch (e) { toast("Kunne ikke åbne filen: " + (e.message || e)); }
    return;
  }
  let file, handle = null;
  if (canFS) {
    try {
      [handle] = await showOpenFilePicker({ types: [{ description: "Portable Markdown eller Markdown", accept: { "text/plain": [".pmd", ".md", ".markdown"] } }] });
      file = await handle.getFile();
    } catch (e) { if (e.name === "AbortError") return; }
  }
  if (!file) [file] = await pickFiles({ accept: ".pmd,.md,.markdown,text/markdown" });
  if (file) await openText(await file.text(), file.name, handle);
}

async function openText(text, name, handle = null) {
  text = text.replace(/^\uFEFF/, "");
  try {
    if (/\.(md|markdown|txt)$/i.test(name) || !text.startsWith("%PMD-")) {
      const images = new Map(); // file name -> bytes
      const missing = new Set();
      const convert = () => md2pmd(text, {
        readFile: (p) => {
          const base = p.split("/").pop();
          if (images.has(base)) return images.get(base);
          missing.add(base);
          return null;
        },
        loadFont: (f) => fontBytes[f], tasks: "fields",
        fallbackTitle: name.replace(/\.[^.]+$/, ""), validate: (t) => pmdCheck.open(t),
      });
      let r = await convert();
      if (missing.size) {
        // A browser cannot read the folder the Markdown came from, so ask for the pictures.
        const list = [...missing];
        const ans = await modal(h("div", {},
          h("p", {}, `Markdown-filen bruger ${list.length === 1 ? "et billede" : list.length + " billeder"} fra din disk:`),
          h("ul", {}, list.map((f) => h("li", {}, h("code", {}, f)))),
          h("p", { class: "hint" }, "Vælg dem, så bliver de indlejret i PMD-filen.")),
          [["Spring over", "skip"], ["Vælg billeder…", "pick", "primary"]]);
        if (ans === "pick") {
          for (const f of await pickFiles({ accept: "image/png,image/jpeg,image/svg+xml", multiple: true }))
            images.set(f.name, new Uint8Array(await f.arrayBuffer()));
          missing.clear();
          r = await convert();
        }
      }
      load(r.text, name.replace(/\.[^.]+$/, "") + ".pmd");
      S.hyphenate = /^da\b/i.test(metaGet("lang"));
      S.dirty = true; S.handle = null;
      const warns = r.warnings.filter((w) => !/billedet .* findes ikke/.test(w));
      if (warns.length) {
        setTimeout(() => modal(h("div", {}, h("h2", { style: "margin-top:0" }, "Konverteret fra Markdown"),
          h("p", {}, "Det meste kom med. Det her er ændret, fordi PMD 0.1 ikke kan det:"),
          h("ul", {}, warns.map((w) => h("li", {}, w)))), [["OK", "ok", "primary"]]), 50);
      } else toast("Konverteret fra Markdown. Gem for at skrive .pmd-filen.");
    } else {
      load(text, name);
      S.handle = handle;
      S.hostRef = null;
    }
  } catch (e) {
    return toast("Kunne ikke åbne filen: " + e.message);
  }
  quiet = true; setEditor(bodyEd, S.body); setEditor(styleEd, S.style); quiet = false;
  updateTitle(); render(); tab(document.body.dataset.tab || "body");
  saveDraft();
}

async function newDocument() {
  if (!(await confirmDiscard())) return;
  const r = await md2pmd(STARTER, { loadFont: (f) => fontBytes[f], validate: (t) => pmdCheck.open(t) });
  load(r.text, "Uden titel.pmd");
  S.handle = null; S.hyphenate = true;
  quiet = true; setEditor(bodyEd, S.body); setEditor(styleEd, S.style); quiet = false;
  updateTitle(); render(); tab("body");
}

// Where a file goes: the File System Access API (a top-level page in Chrome
// or Edge), the claude.ai "downloads" capability (inside an artifact), or a
// plain browser download.
let claudeDownloads = null;
try {
  if (window.claude && typeof window.claude.use === "function")
    window.claude.use("downloads").then((d) => { claudeDownloads = d; }).catch(() => {});
} catch {}
async function deliver(data, name, type) {
  if (HOST && HOST.export) {
    try { return await HOST.export({ name, data, mime: type }); }
    catch (e) { toast("Kunne ikke gemme: " + (e.message || e)); return null; }
  }
  if (claudeDownloads) {
    // The claude.ai frame only saves common file types, so a .pmd goes out as .pmd.txt.
    const filename = /\.(pdf|csv|txt|md|json|html|docx)$/i.test(name) ? name : name + ".txt";
    try {
      await claudeDownloads.save({ filename, data: data instanceof Uint8Array ? data.slice() : data });
      return filename;
    } catch (e) {
      if (e && e.code === "declined") return null;
      if (e && e.code === "rate_limited") { toast("Vent et øjeblik, og prøv igen."); return null; }
      console.warn(e);
    }
  }
  download(data, name, type);
  return name;
}
function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function save(as = false) {
  if (HOST && HOST.documentMode) {
    // The document app saves by itself; hand it the latest text now.
    if (HOST.change) HOST.change(assemble());
    toast("Gemt");
    return true;
  }
  const text = assemble();
  const info = pmdCheck.open(text);
  if (!info.valid) {
    const r = await modal(h("p", {}, "Filen er ikke gyldig PMD lige nu. Gem alligevel?"), [["Annuller", "cancel"], ["Gem", "ok", "primary"]]);
    if (r !== "ok") return false;
  }
  if (HOST && HOST.save) {
    try {
      const r = await HOST.save({ ref: S.hostRef || null, name: S.name, text, as });
      if (!r) return false;
      S.hostRef = r.ref; S.name = r.name || S.name;
      S.dirty = false; updateTitle(); saveDraft();
      toast("Gemt: " + S.name);
      return true;
    } catch (e) { toast("Kunne ikke gemme: " + (e.message || e)); return false; }
  }
  if (canFS) {
    try {
      if (!S.handle || as) {
        S.handle = await showSaveFilePicker({ suggestedName: S.name, types: [{ description: "Portable Markdown", accept: { "text/plain": [".pmd"] } }] });
        S.name = S.handle.name;
      }
      if (S.handle.queryPermission && (await S.handle.queryPermission({ mode: "readwrite" })) !== "granted") {
        if ((await S.handle.requestPermission({ mode: "readwrite" })) !== "granted") throw Object.assign(new Error("ingen tilladelse"), { name: "AbortError" });
      }
      const w = await S.handle.createWritable();
      await w.write(text);
      await w.close();
      S.dirty = false; updateTitle(); saveDraft();
      toast("Gemt: " + S.name);
      return true;
    } catch (e) {
      if (e.name === "AbortError") return false;
      console.warn(e);
    }
  }
  const saved = await deliver(text, S.name, "text/plain;charset=utf-8");
  if (!saved) return false;
  S.dirty = false; updateTitle(); saveDraft();
  toast(saved === S.name ? "Hentet som " + S.name + " (din browser gemmer i Overførsler)"
    : `Gemt som ${saved}. Fjern ".txt" fra navnet, så er det en .pmd-fil.`);
  return true;
}

async function exportPDF() {
  if (!S.body.replace(/[\s\u00A0]/g, "")) return toast("Dokumentet er tomt. Skriv noget, før der laves en PDF.");
  const text = assemble();
  const info = pmdCheck.open(text);
  if (!info.valid) return toast("Ret fejlene, før der kan laves en PDF.");
  let bytes = pmdCheck.pdf();
  try {
    const fields = fieldsOf(pmdCheck.json());
    const labels = new Map(fields.map((f) => [f.name, { label: f.label || f.name, choices: f.choices }]));
    let meta = S.meta.some(([k]) => k === "title") ? S.meta : [["title", S.name.replace(/\.pmd$/i, "")], ...S.meta];
    // PDF/UA needs a language: guess one from the text when Info has none.
    if (!meta.some(([k, v]) => k === "lang" && v)) meta = [...meta, ["lang", detectLang(S.body) || "da"]];
    bytes = await finishPdf(bytes, { meta, labels });
  } catch (e) {
    console.warn("PDF-efterbehandling fejlede; bruger PDF'en som den er", e);
  }
  const saved = await deliver(bytes, S.name.replace(/\.pmd$/i, "") + ".pdf", "application/pdf");
  if (!saved) return;
  const where = typeof saved === "string" ? saved : "PDF'en";
  if (fieldsOf(pmdCheck.json()).length) toast(`Gemt: ${where}. Felterne kan udfyldes i Adobe Reader, Preview, Edge og på iPhone, og svarene kan samles under Formular.`);
  else toast("Gemt: " + where);
}

function help() {
  const row = (a, b) => h("tr", {}, h("td", {}, a), h("td", {}, b));
  const about = h("p", { class: "about" },
    h("b", {}, "PMD Studio " + __PMD_VERSION__), " · af ",
    h("a", { href: "https://github.com/rpaasch", target: "_blank", rel: "noopener" }, "@rpaasch"), " · ",
    h("a", { href: "https://github.com/rpaasch/pmd-studio", target: "_blank", rel: "noopener" }, "github.com/rpaasch/pmd-studio"),
    " · MIT-licens");
  modal(h("div", { class: "help" }, h("h2", { style: "margin-top:0" }, "Sådan bruger du PMD Studio"), about,
    h("div", { class: "scroll", tabindex: "0" },
      h("p", {}, "Du skriver i fanen Tekst til venstre. Til højre ser du siderne, præcis som de bliver trykt. Alt foregår på din egen maskine: intet sendes nogen steder hen."),
      h("h2", {}, "Skriv tekst"),
      h("table", {},
        row("# Overskrift", "Overskrift (## og ### for mindre)"),
        row("*kursiv*  **fed**", "Kursiv og fed"),
        row("- punkt", "Punktliste (to mellemrum foran under-punkter)"),
        row("1. punkt", "Nummereret liste"),
        row("[tekst](https://…)", "Link"),
        row("> citat", "Citat"),
        row("tekst \\", "Linjeskift: en \\ sidst på linjen"),
        row("| a | b |", "Tabel (Indsæt › Tabel giver en skabelon)"),
        row("---", "Vandret streg"),
        row("```", "Kodeblok (en linje med ``` før og efter)")),
      h("h2", {}, "Forskelle fra anden Markdown"),
      h("p", {}, "PMD er strengere end almindelig Markdown, så filen kun kan læses på én måde: lister skrives med “- ”, kursiv med *stjerner* (ikke _streger_), og linjer må kun rykkes ind under et listepunkt. Skriver du noget, PMD ikke forstår, kommer der en forklaring og ofte en Ret-knap nederst."),
      h("h2", {}, "Knapperne"),
      h("table", {},
        row("Ny…", "Nyt dokument fra en skabelon"),
        row("Åbn…", ".pmd-filer og almindelige .md-filer (de bliver konverteret)"),
        row("Gem", "I Chrome og Edge gemmes direkte i filen. Andre browsere henter en kopi"),
        row("Indsæt", "Billeder, tabeller, bokse, sideskift, indholdsfortegnelse og formularfelter"),
        row("PDF / Word", "Gem en kopi som PDF eller Word-dokument"),
        row("Tilpas", "Visning (Markdown, begge eller sider), papir, margener, skrift, farver, sidetal, sidehoved og sidefod"),
        row("Klik på en side", "Ret teksten direkte på siden. Skift+Enter giver et linjeskift"),
        row("Klik i en tabel", "Ret cellen. Knapperne laver nye rækker og kolonner, og Tab går til næste celle"),
        row("Klik på et billede", "Skift billedet, ret beskrivelsen eller fjern det"),
        row("?", "Under teksten: hjælp til det, markøren står i"),
        row("Højreklik, eller tryk med to fingre", "En menu med det, der kan gøres lige dér: lav om til overskrift eller liste, flyt, dupliker, slet, juster kolonner og indsæt blokke"),
        row("Del › Del live", "Skriv sammen med andre i realtid. Ét link kan rette, et andet kun læse. Alt er krypteret"),
        row("Indsæt › Blok med indhold", "Færdige blokke: brevhoved, modtager, hilsen, bånd til kanten, faktaboks, tabeller, tjekliste, tilmelding og meget mere"),
        row("Info", "Titel, forfatter, dato, sprog og dansk orddeling"),
        row("Formular", "Felter, svar og opsamling af svar fra mange filer til CSV")),
      h("h2", {}, "Genveje"),
      h("table", {},
        row("⌘/Ctrl S", "Gem"), row("⇧⌘/Ctrl⇧ S", "Gem som"), row("⌘/Ctrl O", "Åbn"), row("⌘/Ctrl P", "Gem som PDF"),
        row("⌘/Ctrl Z", "Fortryd"), row("⌘/Ctrl F", "Søg i teksten")),
      h("p", { class: "hint" }, "Din tekst gemmes også løbende i browseren, så den ikke forsvinder, hvis fanen lukkes. Det er ikke en erstatning for at gemme filen."))),
    [["Luk", "ok", "primary"]]);
}

async function exportDocx() {
  const text = assemble();
  const info = pmdCheck.open(text);
  if (!info.valid) return toast("Ret fejlene, før der kan laves en Word-fil.");
  toast("Laver Word-fil…");
  try {
    const json = pmdCheck.json();
    const assets = new Map();
    for (const a of S.assets) {
      if (a.type.startsWith("font/")) continue;
      if (a.encoding === "base64") {
        const bin = atob(a.lines.join(""));
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        assets.set(a.id, { type: a.type, bytes, text: a.type === "image/svg+xml" ? new TextDecoder().decode(bytes) : undefined });
      } else {
        const t = a.lines.join("\n");
        assets.set(a.id, { type: a.type, bytes: new TextEncoder().encode(t), text: t });
      }
    }
    const fonts = {};
    const lgc = usesLGC();
    for (const [key, f] of Object.entries(FONTS)) {
      const slot = f.style === "italic" ? (f.weight >= 700 ? "boldItalic" : "italic") : f.weight >= 700 ? "bold" : "regular";
      (fonts[f.family] = fonts[f.family] || {})[slot] = fontBytes[Fonts.fileOf(key, lgc)];
    }
    if (hasAsset(Fonts.SYMBOLS.id)) fonts["DejaVu Sans"] = { regular: fontBytes[Fonts.SYMBOLS.file + ".ttf"] };
    let style = S.style;
    const look = Look.parse(style);
    if (look) style = Look.apply(style, look, S.meta);
    const blob = await toDocx({ json, meta: S.meta, style, form: S.form, assets, fonts });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const saved = await deliver(bytes, S.name.replace(/\.pmd$/i, "") + ".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    if (saved) toast("Word-filen er klar: " + saved + ". Word opdaterer sidetal og indholdsfortegnelse, når den åbnes.");
  } catch (e) {
    console.error(e);
    toast("Kunne ikke lave Word-filen: " + e.message);
  }
}

async function collectDialog() {
  const files = await pickFiles({ accept: ".pmd,.pdf,application/pdf", multiple: true });
  if (!files.length) return;
  // The open document says what the questions are called, for PDFs too.
  pmdCheck.open(assemble({ hyphenate: false }));
  let current = null;
  try { current = pmdCheck.json(); } catch {}
  const docs = [];
  const bad = [];
  for (const f of files.sort((a, b) => a.name.localeCompare(b.name, "da"))) {
    try {
      if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
        const form = await readPdfForm(new Uint8Array(await f.arrayBuffer()));
        if (!form.length) { bad.push(f.name + " (ingen udfyldte felter)"); continue; }
        docs.push({ file: f.name, json: { body: current ? current.body : [], form } });
      } else {
        pmdCheck.open((await f.text()).replace(/^\uFEFF/, ""));
        docs.push({ file: f.name, json: pmdCheck.json() });
      }
    } catch (e) { bad.push(f.name); }
  }
  if (docs.some((d) => d.json.body.length === 0)) {
    // PDFs without a matching open document: columns come from the fields themselves.
    for (const d of docs) if (!d.json.body.length) d.json.body = [{ type: "paragraph", content: d.json.form.map(([name, v]) => ({ type: "directive", name: v === "yes" || v === "no" ? "check" : "field", attrs: { name }, content: [] })) }];
  }
  render(); // the check module holds the current document again
  const { csv, rows, columns } = collect(docs, { labels: true });
  const table = h("table", { class: "grid" });
  rows.forEach((r, i) => table.append(h("tr", {}, r.map((c) => h(i ? "td" : "th", {}, String(c))))));
  const res = await modal(h("div", { class: "collect" },
    h("h2", {}, `${docs.length} formularer, ${columns.length} felter`),
    bad.length ? h("p", { class: "hint" }, "Sprunget over: " + bad.join(", ")) : null,
    h("div", { class: "scroll" }, table)), [["Luk", "close"], ["Hent CSV", "csv", "primary"]]);
  if (res === "csv") deliver(csv, "svar.csv", "text/csv;charset=utf-8");
}

// ---------------------------------------------------------------- drafts
const DB = "pmd-studio";
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("kv", mode);
      const r = fn(tx.objectStore("kv"));
      tx.oncomplete = () => resolve(r && r.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const saveDraft = debounce(() => {
  if (HOST && HOST.documentMode) return; // the shell keeps the file
  const draft = { text: assemble({ hyphenate: false }), hyphenate: S.hyphenate, name: S.name, dirty: S.dirty, at: Date.now() };
  idb("readwrite", (s) => { s.put(draft, "draft"); if (S.handle) s.put(S.handle, "handle"); else s.delete("handle"); }).catch(() => {});
}, 800);
async function loadDraft() {
  try {
    const draft = await idb("readonly", (s) => s.get("draft"));
    if (!draft || !draft.text) return false;
    const handle = await idb("readonly", (s) => s.get("handle"));
    load(draft.text, draft.name);
    S.hyphenate = draft.hyphenate; S.dirty = draft.dirty; S.handle = handle || null;
    if (draft.dirty) setTimeout(() => toast(`Du fortsætter, hvor du slap: "${draft.name}" (ikke gemt endnu).`), 600);
    return true;
  } catch { return false; }
}

function updateTitle() {
  const docMode = HOST && HOST.documentMode;
  $("#docname").textContent = S.name.replace(/\.pmd$/i, "");
  $("#docsub").textContent = S.dirty && !docMode ? "Redigeret" : (S.pages ? (S.pages === 1 ? "1 side" : S.pages + " sider") : "");
  document.title = (S.dirty && !docMode ? "• " : "") + S.name + " — PMD Studio";
  if (HOST && HOST.setTitle) HOST.setTitle(document.title);
}

const STARTER = `---
title: Velkommen til PMD Studio
lang: da
---

# Velkommen til PMD Studio

Skriv din tekst her. Siderne til højre opdateres, mens du skriver, og ser ens ud på alle maskiner.

## Sådan kommer du i gang

- **Ny** giver dig skabeloner: brev, referat, rapport, tilmelding og faktura.
- **Tilpas** vælger visning (Markdown, begge eller kun siderne) og styrer papir, skrift, farver og sidetal.
- Klik på teksten på en side for at rette den direkte.
- *Indsæt* tilføjer billeder, tabeller, formularfelter og en indholdsfortegnelse med sidetal.
- **Gem** skriver en .pmd-fil, og **PDF** laver en PDF.

| Fane | Hvad den indeholder |
|:--|:--|
| Tekst | Selve teksten i Markdown |
| Info | Titel, forfatter, dato og dansk orddeling |
| Filer | Indlejrede billeder og fonte |
| Formular | Felter og opsamling af svar |
| CSS | Den rå CSS (Tilpas › Rediger CSS) |

Dansk orddeling er slået til, så lange ord som arbejdsmiljørepræsentant og skolebestyrelsesmøde kan deles pænt.
`;

// ---------------------------------------------------------------- start
async function start() {
  if (!("DecompressionStream" in window) || !("WebAssembly" in window)) {
    throw new Error("din browser er for gammel. Brug en nyere udgave af Chrome, Edge, Safari (16.4 eller nyere) eller Firefox.");
  }
  const wasm = await gunzipBase64(A.wasm);
  pmdCheck = await PMD.load(wasm);
  pmdView = await PMD.load(wasm);
  pmdThumb = await PMD.load(wasm);
  for (const [file, b64] of Object.entries(A.fonts)) fontBytes[file] = await gunzipBase64(b64);
  hyph = new Hyphenator(A.patterns);

  makeEditors();
  showContext();
  initialView();
  uiFonts();
  view = PMDViewer.mount($("#pages"), pmdView, "%PMD-0.1\n%PMD:meta\ntitle: x\n%PMD:body\n%PMD:end\n", {
    scroller: $("#preview"),
    hidePDF: true,
    hideProblems: true,
    onOpenLink: HOST && HOST.openLink ? (u) => HOST.openLink(u) : undefined,
    fieldLabel: (name) => fieldLabels.get(name) || name,
    onChange(next) {
      const doc = container.parse(next);
      S.form = container.entries(container.section(doc, "form"));
      S.dirty = true; updateTitle(); saveDraft();
      if (!$("#tab-form").hidden) renderForm();
    },
  });

  for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => tab(b.dataset.tab);
  $("#btn-new").onclick = chooseTemplate;
  $("#btn-open").onclick = openFile;
  $("#btn-save").onclick = () => save();
  $("#btn-saveas").onclick = () => save(true);
  $("#btn-pdf").onclick = exportPDF;
  $("#btn-docx").onclick = exportDocx;
  $("#btn-help").onclick = help;
  for (const b of document.querySelectorAll(".tabs button")) { b.setAttribute("role", "tab"); b.setAttribute("aria-controls", "tab-" + b.dataset.tab); }
  for (const p of document.querySelectorAll(".pane")) {
    p.setAttribute("role", "tabpanel");
    if (p.classList.contains("panel")) p.tabIndex = 0; // scrollable with the keyboard
  }
  $("#btn-problems").onclick = () => $("#problems").classList.toggle("open");
  $("#btn-custom").onclick = () => ($("#custom").hidden ? openCustom() : closeCustom());
  $("#btn-liveshare").addEventListener("click", () => (live ? liveDialog() : liveDialog()));
  $("#btn-livejoin").addEventListener("click", askJoin);
  $("#btn-live").onclick = liveDialog;
  $("#custom").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeCustom(); $("#btn-custom").focus(); } });
  // The on-screen keyboard makes the window lower: only a change of width
  // moves the text on the pages, so only that closes the editor there.
  let lastWidth = innerWidth;
  addEventListener("resize", () => {
    placeCustom();
    if (Math.abs(innerWidth - lastWidth) > 2) { lastWidth = innerWidth; peClose(true); }
  });
  peInit();
  const doInsert = (v) => {
    if (v === "image") insertImage();
    else if (v === "field" || v === "check" || v === "choice") insertField(v);
    else if (v === "break") insertText(":: page-break", true);
    else if (v === "table") insertText("| Overskrift | Overskrift |\n|:--|:--|\n| Celle | Celle |", true);
    else if (v === "note") insertText("::: note\nTekst i en boks.\n:::", true);
    else if (v === "toc") insertTOC();
    else if (v === "block") chooseBlock(document.body.dataset.view === "pages" ? S.body.split("\n").length : null);
    else if (v === "recalc") recalc();
  };
  for (const b of document.querySelectorAll("[data-insert]")) b.addEventListener("click", () => doInsert(b.dataset.insert));
  popupMenu($("#btn-insert"), $("#menu-insert"));
  popupMenu($("#btn-share"), $("#menu-share"));
  if (!canFS) $("#btn-saveas").title = "Din browser kan ikke gemme direkte i en fil, så filen hentes i stedet";

  // Links in the app itself (help, status bar) open in the system browser
  // when a desktop or document app hosts the page.
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest('a[href^="https://"]');
    if (a && HOST && HOST.openLink && !a.closest("#pages")) { e.preventDefault(); HOST.openLink(a.href); }
  });

  // ⌘P / Ctrl+P makes the PDF instead of printing the editor itself;
  // ⌘S, ⇧⌘S and ⌘O also work outside the text editor.
  addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "p" && !e.shiftKey) { e.preventDefault(); exportPDF(); }
    else if (e.target.closest && e.target.closest(".cm-editor")) return; // the editor's own keymap has these
    else if (k === "s") { e.preventDefault(); save(e.shiftKey); }
    else if (k === "o" && !e.shiftKey) { e.preventDefault(); openFile(); }
  });

  // Drag and drop anywhere.
  addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("drop"); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("drop"); });
  addEventListener("drop", async (e) => {
    e.preventDefault(); document.body.classList.remove("drop");
    const item = e.dataTransfer.items && e.dataTransfer.items[0];
    let handle = null;
    if (item && item.getAsFileSystemHandle && canFS) { try { handle = await item.getAsFileSystemHandle(); } catch {} }
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (/^image\//.test(f.type)) return toast("Brug Indsæt → Billede for at indlejre et billede.");
    if (await confirmDiscard()) openText(await f.text(), f.name, handle && handle.kind === "file" ? handle : null);
  });
  addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });

  // Files opened with the app installed as a PWA (file handling), if supported.
  if ("launchQueue" in window) {
    launchQueue.setConsumer(async (p) => {
      if (!p.files || !p.files.length) return;
      const handle = p.files[0];
      const f = await handle.getFile();
      openText(await f.text(), f.name, handle);
    });
  }

  if (HOST) {
    document.body.classList.add("host", HOST.documentMode ? "host-doc" : "host-desktop");
    if (HOST.title) document.title = HOST.title;
  }
  // A document app hands over its file; an empty new file starts with the templates.
  window.pmdHostCanClose = async () => !S.dirty || (HOST && HOST.documentMode) || (await confirmDiscard());
  window.pmdHostLoad = async (text, name) => {
    if (text && text.trim()) await openText(text, name || "Dokument.pmd", null);
    else { resetState(); S.name = name || "Uden titel.pmd"; setTimeout(chooseTemplate, 50); }
    S.dirty = false; updateTitle();
  };
  if (HOST && HOST.documentMode) {
    // The shell calls pmdHostLoad when it is ready; until then show the welcome text.
    const r = await md2pmd(STARTER, { loadFont: (f) => fontBytes[f], validate: (t) => pmdCheck.open(t) });
    load(r.text, "Velkommen.pmd");
  } else if (HOST && HOST.initial) {
    const first = await HOST.initial();
    if (first) { await openText(first.text, first.name, null); S.hostRef = first.ref || null; }
  }
  if (!HOST && /[#&](rediger|laes)=/.test(location.hash)) { await joinLive(location.href, false); }
  else if (S.body) { /* already loaded by the host */ }
  else if (!(await loadDraft())) {
    const r = await md2pmd(STARTER, { loadFont: (f) => fontBytes[f], validate: (t) => pmdCheck.open(t) });
    load(r.text, "Velkommen.pmd");
    S.style = Look.apply("", { ...Look.DEFAULTS }, S.meta);
    pruneFonts(); fixFonts();
    S.hyphenate = true;
  }
  quiet = true; setEditor(bodyEd, S.body); setEditor(styleEd, S.style); quiet = false;
  updateTitle();
  render();
  tab("body");
  document.body.classList.add("ready");
  if (HOST && HOST.ready) HOST.ready();
}

start().catch((e) => {
  console.error(e);
  document.body.innerHTML = `<p style="padding:2em;font:15px system-ui">PMD Studio kunne ikke starte: ${e.message}</p>`;
});
