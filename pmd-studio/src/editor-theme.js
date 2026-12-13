// Editor colours after Xcode's default light and dark themes, so the text
// side of PMD Studio sits naturally next to other Mac apps.
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

function chrome(dark) {
  const c = dark
    ? { bg: "#1f1f24", fg: "#dfdfe0", gutter: "#8e8e93", active: "rgba(255,255,255,.045)", activeGutter: "#c8c8cc",
        sel: "rgba(10,132,255,.36)", selBlur: "rgba(255,255,255,.14)", cursor: "#f2f2f2", line: "rgba(255,255,255,.08)",
        match: "rgba(255,214,10,.22)", panel: "#2a2a2f" }
    : { bg: "#ffffff", fg: "#1d1d1f", gutter: "#737378", active: "rgba(0,122,255,.045)", activeGutter: "#4a4a4f",
        sel: "rgba(0,122,255,.22)", selBlur: "rgba(0,0,0,.09)", cursor: "#1d1d1f", line: "rgba(0,0,0,.07)",
        match: "rgba(255,204,0,.35)", panel: "#f5f5f7" };
  return EditorView.theme({
    "&": { color: c.fg, backgroundColor: c.bg, fontSize: "13px" },
    ".cm-scroller": { fontFamily: MONO, lineHeight: "1.6" },
    ".cm-content": { caretColor: c.cursor, padding: "10px 0 40vh" },
    ".cm-line": { padding: "0 16px 0 6px" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: c.cursor, borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: c.sel },
    ".cm-selectionBackground": { backgroundColor: c.selBlur },
    ".cm-content ::selection": { backgroundColor: c.sel },
    ".cm-activeLine": { backgroundColor: c.active },
    ".cm-gutters": { backgroundColor: c.bg, color: c.gutter, border: "none", fontSize: "11px" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 14px", minWidth: "34px" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: c.activeGutter },
    ".cm-foldGutter .cm-gutterElement": { color: c.gutter, opacity: ".7" },
    ".cm-foldPlaceholder": { background: c.line, border: "none", color: c.gutter, borderRadius: "4px", padding: "0 6px" },
    ".cm-selectionMatch": { backgroundColor: c.match },
    ".cm-searchMatch": { backgroundColor: c.match, outline: "none" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: dark ? "rgba(255,214,10,.45)" : "rgba(255,204,0,.6)" },
    ".cm-panels": { backgroundColor: c.panel, color: c.fg, fontFamily: "inherit" },
    ".cm-panels.cm-panels-bottom": { borderTop: "1px solid " + c.line },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid " + c.line },
    ".cm-panel input, .cm-panel button, .cm-panel label": { fontSize: "12px" },
    ".cm-tooltip": { border: "none", borderRadius: "8px", backgroundColor: c.panel, boxShadow: "0 6px 24px rgba(0,0,0,.18), 0 0 0 .5px rgba(0,0,0,.18)" },
    ".cm-diagnostic": { padding: "6px 10px" },
  }, { dark });
}

const light = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700", color: "#0b4f9e", fontSize: "1.12em" },
  { tag: [t.heading2, t.heading3], fontWeight: "700", color: "#0b4f9e" },
  { tag: [t.heading4, t.heading5, t.heading6, t.heading], fontWeight: "600", color: "#0b4f9e" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "#0e67d6" },
  { tag: t.monospace, color: "#c41a16" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "#8a8a8f" },
  { tag: t.quote, color: "#5d6c79", fontStyle: "italic" },
  { tag: [t.keyword, t.propertyName], color: "#9b2393" },
  { tag: [t.number, t.unit], color: "#1c00cf" },
  { tag: [t.string, t.special(t.string)], color: "#c41a16" },
  { tag: [t.className, t.tagName, t.typeName], color: "#0b4f79" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#5d6c79", fontStyle: "italic" },
  { tag: [t.color, t.atom, t.bool], color: "#1c00cf" },
  { tag: [t.punctuation, t.bracket, t.operator], color: "#6c6c70" },
  { tag: t.invalid, color: "#d12f1b" },
]);
const dark = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700", color: "#6bdfff", fontSize: "1.12em" },
  { tag: [t.heading2, t.heading3], fontWeight: "700", color: "#6bdfff" },
  { tag: [t.heading4, t.heading5, t.heading6, t.heading], fontWeight: "600", color: "#6bdfff" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700", color: "#ffffff" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "#5cb1ff" },
  { tag: t.monospace, color: "#fc6a5d" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "#7f8c98" },
  { tag: t.quote, color: "#9ca7b2", fontStyle: "italic" },
  { tag: [t.keyword, t.propertyName], color: "#fc5fa3" },
  { tag: [t.number, t.unit], color: "#d0bf69" },
  { tag: [t.string, t.special(t.string)], color: "#fc6a5d" },
  { tag: [t.className, t.tagName, t.typeName], color: "#5dd8ff" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#7f8c98", fontStyle: "italic" },
  { tag: [t.color, t.atom, t.bool], color: "#d0bf69" },
  { tag: [t.punctuation, t.bracket, t.operator], color: "#9a9aa0" },
  { tag: t.invalid, color: "#ff6b5e" },
]);

export const macLight = [chrome(false), syntaxHighlighting(light)];
export const macDark = [chrome(true), syntaxHighlighting(dark)];
