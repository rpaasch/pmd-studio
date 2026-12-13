"use strict";
// Inserts soft hyphens (U+00AD) into the body of a PMD file, using Liang
// hyphenation patterns (the same algorithm as TeX and LibreOffice).
//
// PMD has no automatic hyphenation (LAYOUT.md 6.6), but a soft hyphen is a
// break opportunity with no width, and a hyphen is drawn only when the line
// breaks there. So the result is still valid PMD, and the pages only change
// where a word is actually broken.

const container = require("./container");

const SHY = "\u00AD";

class Hyphenator {
  /**
   * @param {string} patternText one Liang pattern per line, e.g. ".an3k"
   * @param {{left?:number,right?:number,minLength?:number}} opts
   */
  constructor(patternText, opts = {}) {
    this.left = opts.left ?? 2;
    this.right = opts.right ?? 3;
    this.minLength = opts.minLength ?? 6;
    this.patterns = new Map();
    this.maxLen = 0;
    for (const raw of patternText.split("\n")) {
      const p = raw.trim();
      if (!p || p.startsWith("%")) continue;
      const letters = p.replace(/\d/g, "");
      const values = new Array(letters.length + 1).fill(0);
      let k = 0;
      for (const ch of p) {
        if (ch >= "0" && ch <= "9") values[k] = Number(ch);
        else k++;
      }
      this.patterns.set(letters, values);
      if (letters.length > this.maxLen) this.maxLen = letters.length;
    }
  }

  /** Positions (indexes into the word) where a break may go before that character. */
  points(word) {
    const w = "." + word.toLowerCase() + ".";
    const chars = Array.from(w);
    const n = chars.length;
    const pts = new Array(n + 1).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j <= Math.min(n, i + this.maxLen); j++) {
        const v = this.patterns.get(chars.slice(i, j).join(""));
        if (!v) continue;
        for (let k = 0; k < v.length; k++) if (v[k] > pts[i + k]) pts[i + k] = v[k];
      }
    }
    const len = n - 2;
    let out = [];
    for (let k = this.left; k <= len - this.right; k++) {
      if (pts[k + 1] % 2 === 1) out.push(k);
    }
    // Every piece between two breaks must have at least two letters and a
    // vowel. This removes breaks like "fravær-s-samtale".
    const vowel = /[aeiouyæøåéèêàáäöü]/i;
    const letters = Array.from(word);
    for (let pass = 0; pass < 4; pass++) {
      const bounds = [0, ...out, len];
      const bad = bounds.findIndex((b, i) => {
        if (i === bounds.length - 1) return false;
        const piece = letters.slice(b, bounds[i + 1]).join("");
        return piece.length < 2 || !vowel.test(piece);
      });
      if (bad < 0) break;
      // Merge the piece with the one before it (or after it, if it is first).
      out.splice(bad === 0 ? 0 : bad - 1, 1);
    }
    return out;
  }

  /** The word with soft hyphens at every allowed break. */
  word(word) {
    const clean = word.replaceAll(SHY, "");
    const chars = Array.from(clean);
    if (chars.length < this.minLength) return clean;
    const at = new Set(this.points(clean));
    let out = "";
    chars.forEach((c, i) => {
      if (at.has(i)) out += SHY;
      out += c;
    });
    return out;
  }
}

// Things in a line of Markdown that are not prose and must stay as written.
// Order matters: the first alternative that matches at a position wins.
const PROTECTED = new RegExp(
  [
    "\\\\[\\s\\S]",                         // an escape
    "(`+)[\\s\\S]*?\\1",                   // a code span
    "\\{(?:\"(?:\\\\.|[^\"\\\\])*\"|[^}\"])*\\}", // an attribute block
    "\\]\\([^\\s)]*(?:\\([^\\s)]*\\))*[^\\s)]*\\)", // a link target
    "(?<![\\p{L}\\p{N}:]):[a-z][a-z0-9-]*", // an inline directive name
    "[a-zA-Z][a-zA-Z0-9+.-]*:\\/\\/\\S+",  // a URL
    "mailto:\\S+|\\S+@\\S+\\.\\S+",           // an e-mail address
  ].join("|"),
  "gu"
);
const WORD = /[\p{L}\u00AD]+/gu;

/**
 * Hyphenates one line of body text. `skip(word)` can veto a word.
 */
function hyphenateLine(line, h, skip) {
  let out = "";
  let last = 0;
  const doText = (text) =>
    text.replace(WORD, (w) => {
      const clean = w.replaceAll(SHY, "");
      if (skip && skip(clean)) return w;
      return h.word(clean);
    });
  PROTECTED.lastIndex = 0;
  let m;
  while ((m = PROTECTED.exec(line))) {
    out += doText(line.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
    if (m[0].length === 0) PROTECTED.lastIndex++;
  }
  return out + doText(line.slice(last));
}

/** Collects the letter runs of every comment `quote`, so those words stay as written. */
function quotedWords(doc) {
  const sec = container.section(doc, "comments");
  const words = new Set();
  if (!sec) return words;
  for (const l of sec.lines) {
    for (const q of l.matchAll(/quote="((?:\\.|[^"\\])*)"/g)) {
      for (const w of q[1].matchAll(WORD)) words.add(w[0].replaceAll(SHY, "").toLowerCase());
    }
  }
  return words;
}

/**
 * Hyphenates the body of a PMD file.
 * @returns {{text:string, words:number}}
 */
function hyphenateFile(text, h, opts = {}) {
  const doc = container.parse(text);
  const body = container.section(doc, "body");
  if (!body) throw new Error("the file has no body section");
  const quoted = quotedWords(doc);
  const skip = (w) => {
    if (opts.skipHeadings && skip.heading) return true;
    const lw = w.toLowerCase();
    for (const q of quoted) if (q.length > 1 && lw.includes(q)) return true;
    return false;
  };
  let fence = null;
  let changed = 0;
  body.lines = body.lines.map((line) => {
    // Strip quote and list-item prefixes to see what kind of line this is.
    const inner = line.replace(/^(?:>\s?| {2,3}|- |\d{1,9}\. )*/, "");
    const f = /^(`{3,})/.exec(inner);
    if (fence) {
      if (f && f[1].length >= fence && /^`+\s*$/.test(inner)) fence = null;
      return line;
    }
    if (f) { fence = f[1].length; return line; }
    if (/^:{2,}/.test(inner)) return line; // directive lines: names and attributes only
    if (/^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(inner)) return line; // table delimiter row
    if (/^---\s*$/.test(inner)) return line;
    skip.heading = /^#{1,6} /.test(inner);
    const next = hyphenateLine(line, h, skip);
    if (next !== line) changed++;
    return next;
  });
  return { text: container.serialize(doc), lines: changed };
}

/** Removes every soft hyphen from the body. */
function unhyphenateFile(text) {
  const doc = container.parse(text);
  const body = container.section(doc, "body");
  body.lines = body.lines.map((l) => l.replaceAll(SHY, ""));
  return container.serialize(doc);
}

module.exports = { Hyphenator, hyphenateFile, unhyphenateFile, hyphenateLine, SHY };
