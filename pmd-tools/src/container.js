"use strict";
// Splits a PMD file into its sections and puts it back together.
// PMD 0.1, section 2: the first line is %PMD-<major>.<minor>; every line that
// begins with %PMD: is a section marker; the file ends with %PMD:end + LF.

const MARKER = "%PMD:";

function parse(text) {
  text = text.replace(/^\uFEFF/, "");
  if (text.includes("\r")) throw new Error("the file contains carriage returns (PMD requires LF line ends)");
  const lines = text.split("\n");
  if (!/^%PMD-\d+\.\d+$/.test(lines[0])) throw new Error("not a PMD file: the first line must be %PMD-<major>.<minor>");
  const version = lines[0].slice(5);
  const sections = [];
  let cur = null;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith(MARKER)) {
      const [name, ...args] = line.slice(MARKER.length).split(" ");
      cur = { name, args, lines: [], start: i + 1 };
      sections.push(cur);
      if (name === "end") break;
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  return { version, sections };
}

function serialize(doc) {
  let out = "%PMD-" + doc.version + "\n";
  for (const s of doc.sections) {
    out += MARKER + [s.name, ...s.args].join(" ") + "\n";
    if (s.name === "end") break;
    for (const l of s.lines) out += l + "\n";
  }
  return out;
}

function section(doc, name) {
  return doc.sections.find((s) => s.name === name);
}

/** Reads `key: value` lines (meta and form sections). */
function entries(sec) {
  const out = [];
  if (!sec) return out;
  for (const l of sec.lines) {
    const m = /^([a-z][a-z0-9-]*):\s*(.*?)\s*$/.exec(l);
    if (m) out.push([m[1], m[2]]);
  }
  return out;
}

module.exports = { parse, serialize, section, entries, MARKER };
