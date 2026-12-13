"use strict";
// Which built-in font files a document needs.
//
// The built-in faces come in two cuts: a small Latin one (Danish, English and
// the rest of Western Europe) and a larger one that adds Greek, Cyrillic and
// Vietnamese (LGC). A document starts with the small cut and moves to the
// larger one only when its text needs it. Arrows, maths and other symbols
// that Noto Serif and Noto Sans lack come from a fallback family, a subset
// of DejaVu Sans, which every built-in font-family list names last.

const COV = require("../data/coverage.json");

const FONTS = {
  "serif-400-normal": { file: "NotoSerif-Regular", family: "Noto Serif", weight: 400, style: "normal" },
  "serif-700-normal": { file: "NotoSerif-Bold", family: "Noto Serif", weight: 700, style: "normal" },
  "serif-400-italic": { file: "NotoSerif-Italic", family: "Noto Serif", weight: 400, style: "italic" },
  "serif-700-italic": { file: "NotoSerif-BoldItalic", family: "Noto Serif", weight: 700, style: "italic" },
  "sans-400-normal": { file: "NotoSans-Regular", family: "Noto Sans", weight: 400, style: "normal" },
  "sans-700-normal": { file: "NotoSans-Bold", family: "Noto Sans", weight: 700, style: "normal" },
  "sans-400-italic": { file: "NotoSans-Italic", family: "Noto Sans", weight: 400, style: "italic" },
  "sans-700-italic": { file: "NotoSans-BoldItalic", family: "Noto Sans", weight: 700, style: "italic" },
  "mono-400-normal": { file: "NotoSansMono-Regular", family: "Noto Sans Mono", weight: 400, style: "normal" },
  "mono-700-normal": { file: "NotoSansMono-Bold", family: "Noto Sans Mono", weight: 700, style: "normal" },
};
const SYMBOLS = { id: "symbols", file: "DejaVuSans-Symbols", family: "DejaVu Sans" };
const FALLBACK = '"DejaVu Sans"';

/** The file name of a face in a cut. */
const fileOf = (key, lgc) => FONTS[key].file + (lgc ? "-LGC" : "") + ".ttf";

function inRanges(ranges, cp) {
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < ranges[mid][0]) hi = mid - 1;
    else if (cp > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/** What a character needs: null (the Latin cut has it), "lgc", "symbols" or "none" (no built-in font has it). */
function need(cp) {
  if (cp < 0x80 || inRanges(COV.latin["NotoSerif-Regular"], cp)) return null;
  if (inRanges(COV.lgc["NotoSerif-Regular"], cp)) return "lgc";
  if (inRanges(COV.sym, cp)) return "symbols";
  return "none";
}

/** What a text needs, all together. */
function needs(text) {
  const out = { lgc: false, symbols: false, none: [] };
  for (const ch of text) {
    const n = need(ch.codePointAt(0));
    if (n === "lgc") out.lgc = true;
    else if (n === "symbols") out.symbols = true;
    else if (n === "none" && !/\s/.test(ch) && out.none.length < 10 && !out.none.includes(ch)) out.none.push(ch);
  }
  return out;
}

/** The code point in a missing-glyph message: "… for `φ` (U+03C6)". */
function missingChar(message) {
  const m = /\(U\+([0-9A-F]{4,6})\)/i.exec(message || "");
  return m ? parseInt(m[1], 16) : null;
}

/** @font-face rules for the symbols fallback: one file serves every weight and style. */
function symbolRules() {
  return [[400, "normal"], [700, "normal"], [400, "italic"], [700, "italic"]]
    .map(([w, s]) => `@font-face { font-family: "${SYMBOLS.family}"; src: url(asset:${SYMBOLS.id}); font-weight: ${w}; font-style: ${s}; }`);
}

/** Adds the fallback family to every built-in font-family list in a stylesheet that lacks it. */
function withFallback(css) {
  // Not inside @font-face rules: those name exactly one family.
  return css.replace(/@font-face\s*\{[^}]*\}|(font-family:\s*"Noto (?:Serif|Sans|Sans Mono)")(\s*[;}])/g,
    (m, decl, end) => (decl ? `${decl}, ${FALLBACK}${end}` : m));
}

module.exports = { FONTS, SYMBOLS, FALLBACK, fileOf, need, needs, missingChar, symbolRules, withFallback, COV };
