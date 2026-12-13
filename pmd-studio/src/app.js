// PMD Studio — a browser editor for Portable Markdown files.
// Everything runs locally: the reference implementation (pmd-rs) as
// WebAssembly lays the pages out, and files are opened and saved on the
// user's own disk.

import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, highlightSpecialChars } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { css } from "@codemirror/lang-css";
import { syntaxHighlighting, defaultHighlightStyle, foldGutter } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { setDiagnostics, lintGutter } from "@codemirror/lint";
import { macLight, macDark } from "./editor-theme.js";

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
      extensions: [baseExt(), markdown(), EditorView.contentAttributes.of({ "aria-label": "Tekst (Markdown)" }), EditorView.updateListener.of((u) => {
        if (u.docChanged) { S.body = u.state.doc.toString(); changed(); }
      })],
    }),
  });
  styleEd = new EditorView({
    parent: $("#ed-style"),
    state: EditorState.create({
      doc: S.style,
      extensions: [baseExt(), css(), EditorView.contentAttributes.of({ "aria-label": "Stil (CSS)" }), EditorView.updateListener.of((u) => {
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
  if (ed.state.doc.toString() === text) return;
  ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: text } });
}
function syncEditors() {
  quiet = true;
  setEditor(bodyEd, S.body);
  setEditor(styleEd, S.style);
  quiet = false;
}
let quiet = false;

// ---------------------------------------------------------------- preview
let lastValid = null;
let renderCost = 0;
let refreshTimer;
// Long documents take longer to lay out, so wait a little longer while typing.
const refresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(render, Math.min(1200, 200 + renderCost * 2)); };
const pushToHost = debounce(() => { if (HOST && HOST.documentMode && HOST.change) HOST.change(assemble()); }, 400);
function changed() {
  if (quiet) return;
  pushToHost();
  if (S.layout) { S.layout = null; toast("Den gemte opsætning (layout-sektionen) er fjernet, fordi dokumentet er ændret."); }
  if (S.signature && !S.signatureWarned) { S.signatureWarned = true; toast("Dokumentet er signeret. Ændringer kan gøre signaturen ugyldig."); }
  S.dirty = true;
  updateTitle();
  refresh();
  saveDraft();
}

function render() {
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
  if (name === "look") renderLook();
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
function renderLook() {
  const box = $("#tab-look");
  box.innerHTML = "";
  const st = lookSettings();
  const managed = !!Look.parse(S.style);
  const sel = (key, label, options) => h("label", { class: "row" }, h("span", {}, label),
    h("select", { onchange: (e) => setLook({ [key]: e.target.value }) },
      options.map(([v, t]) => h("option", { value: v, selected: String(st[key]) === String(v) }, t))));
  const num = (key, label, min, max, step, unit) => h("label", { class: "row" }, h("span", {}, label),
    h("div", { class: "range" },
      h("input", { type: "range", min, max, step, value: st[key], oninput: (e) => { e.target.nextSibling.textContent = e.target.value + unit; }, onchange: (e) => setLook({ [key]: Number(e.target.value) }) }),
      h("output", {}, st[key] + unit)));
  const chk = (key, label) => h("label", { class: "check" },
    h("input", { type: "checkbox", checked: !!st[key], onchange: (e) => setLook({ [key]: e.target.checked }) }), " " + label);
  const swatches = ["#1d1d1f", "#2e6e5a", "#1f4e79", "#7a3e9d", "#a33b2f", "#b36b00"];

  if (!managed) box.append(h("p", { class: "hint banner" }, "Dokumentet styres af sin egen CSS (fanen Stil). Ændrer du noget her, lægges menuernes valg sidst i stilen, så de vinder."));
  box.append(
    h("h2", {}, "Side"),
    sel("size", "Papir", [["A4", "A4"], ["A5", "A5"], ["letter", "US Letter"], ["legal", "US Legal"]]),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: st.landscape, onchange: (e) => setLook({ landscape: e.target.checked }) }), " Liggende"),
    sel("margin", "Margener", [[15, "Smalle (15 mm)"], [20, "Mellem (20 mm)"], [25, "Normale (25 mm)"], [30, "Brede (30 mm)"], [35, "Meget brede (35 mm)"]]),

    h("h2", {}, "Skrift"),
    sel("bodyFont", "Brødtekst", [["serif", "Noto Serif (med fødder)"], ["sans", "Noto Sans (uden fødder)"]]),
    sel("headingFont", "Overskrifter", [["same", "Som brødteksten"], ["serif", "Noto Serif"], ["sans", "Noto Sans"]]),
    num("fontSize", "Størrelse", 8, 14, 0.5, " pt"),
    num("lineHeight", "Linjeafstand", 1.1, 2, 0.05, ""),
    sel("align", "Justering", [["start", "Venstrestillet"], ["justify", "Lige margener (justeret)"]]),
    sel("paragraphs", "Afsnit", [["space", "Luft mellem afsnit"], ["indent", "Indrykket første linje"]]),

    h("h2", {}, "Farve"),
    h("div", { class: "row" }, h("span", {}, "Overskrifter og links"),
      h("div", { class: "swatches" },
        swatches.map((c) => h("button", { class: "swatch" + (st.accent === c ? " on" : ""), style: `background:${c}`, title: c, "aria-label": "Farve " + c, "aria-pressed": String(st.accent === c), onclick: () => { setLook({ accent: c }); renderLook(); } })),
        h("input", { type: "color", "aria-label": "Vælg en anden farve", value: st.accent, onchange: (e) => { setLook({ accent: e.target.value }); renderLook(); } }))),

    h("h2", {}, "Sidetal, sidehoved og sidefod"),
    sel("pageNumbers", "Sidetal", [["none", "Ingen"], ["bottom-center", "Nederst i midten"], ["bottom-right", "Nederst til højre"], ["bottom-left", "Nederst til venstre"], ["top-right", "Øverst til højre"]]),
    sel("pageFormat", "Format", [["n", "1"], ["side-n", "Side 1"], ["n-af-m", "1 / 5"], ["side-n-af-m", "Side 1 af 5"]]),
    chk("firstPage", "Vis sidetal og sidehoved på første side"),
    sel("header", "Sidehoved", [["none", "Intet"], ["title", "Dokumentets titel"], ["title-date", "Titel og dato"]]),
    h("label", { class: "row" }, h("span", {}, "Tekst i sidefod"),
      h("input", { value: st.footerText || "", placeholder: "Fx skolens eller firmaets navn", onchange: (e) => setLook({ footerText: e.target.value.replace(/["\\]/g, "") }) })),

    h("h2", {}, "Tabeller og tal"),
    sel("tables", "Tabeller", [["lines", "Vandrette linjer"], ["grid", "Gitter"], ["plain", "Uden linjer"]]),
    sel("numbers", "Tal i tabeller", [["da", "Dansk: 1.234,50"], ["en", "Engelsk: 1234.50"]]),
  );
  if (managed) box.append(h("p", { class: "hint" }, "Valgene skrives som almindelig CSS sidst i fanen Stil, så filen ser ens ud i alle PMD-programmer."),
    h("button", { onclick: () => { S.style = Look.strip(S.style); pruneFonts(); quiet = true; setEditor(styleEd, S.style); quiet = false; changed(); renderLook(); } }, "Fjern menuernes valg"));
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
async function insertImage() {
  const files = await pickFiles({ accept: "image/png,image/jpeg,image/svg+xml", multiple: false });
  const f = files[0];
  if (!f) return;
  const type = f.type || (/\.svg$/i.test(f.name) ? "image/svg+xml" : "");
  if (!["image/png", "image/jpeg", "image/svg+xml"].includes(type)) return toast("PMD kan kun indlejre PNG, JPEG og SVG.");
  const id = uniqueId(f.name.replace(/\.[^.]+$/, ""));
  const bytes = new Uint8Array(await f.arrayBuffer());
  let enc = "base64", lines = [];
  const text = type === "image/svg+xml" ? new TextDecoder().decode(bytes) : null;
  if (text && !text.split("\n").some((l) => l.startsWith("%PMD:"))) {
    enc = "utf8"; lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  } else {
    let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const b64 = btoa(bin); for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  }
  S.assets.push({ id, type, encoding: enc, lines });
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
        row("Udseende", "Papir, margener, skrift, farver, sidetal, sidehoved og sidefod"),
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
- Fanen *Udseende* styrer papir, margener, skrift, farver, sidetal og sidehoved med menuer.
- *Indsæt* tilføjer billeder, tabeller, formularfelter og en indholdsfortegnelse med sidetal.
- **Gem** skriver en .pmd-fil, og **PDF** laver en PDF.

| Fane | Hvad den indeholder |
|:--|:--|
| Tekst | Selve teksten i Markdown |
| Udseende | Menuer til layout |
| Info | Titel, forfatter, dato og dansk orddeling |
| Filer | Indlejrede billeder og fonte |
| Formular | Felter og opsamling af svar |
| Stil | Den rå CSS, hvis du vil skrive den selv |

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
  $("#btn-view").onclick = () => {
    const on = document.body.classList.toggle("show-preview");
    $("#btn-view .tl").textContent = on ? "Rediger" : "Sider";
  };
  const doInsert = (v) => {
    if (v === "image") insertImage();
    else if (v === "field" || v === "check" || v === "choice") insertField(v);
    else if (v === "break") insertText(":: page-break", true);
    else if (v === "table") insertText("| Overskrift | Overskrift |\n|:--|:--|\n| Celle | Celle |", true);
    else if (v === "note") insertText("::: note\nTekst i en boks.\n:::", true);
    else if (v === "toc") insertTOC();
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
  if (S.body) { /* already loaded by the host */ }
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
