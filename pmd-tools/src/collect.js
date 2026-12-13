"use strict";
// Gathers the answers of many filled-in PMD forms into one table.
//
// A PMD form keeps its answers in their own section, one `name: value` per
// line (SPEC.md 2.3), so no PDF parsing or OCR is needed. The questions come
// from the body: each :field, :check and :choice directive, with the text
// beside it as its label.

function textOf(nodes) {
  return textOfRaw(nodes).replace(/\u00AD/g, "");
}
function textOfRaw(nodes) {
  if (!Array.isArray(nodes)) return ""; // a joined table cell, {join: …}
  let s = "";
  for (const n of nodes || []) {
    if (n.type === "text") s += n.text;
    else if (n.type === "code") s += n.text;
    else if (n.content) s += textOfRaw(n.content);
  }
  return s;
}

/** The fields of a document, in the order they appear, with a label for each. */
function fieldsOf(json) {
  const fields = []; // {name, kind, label, choices:[{value,label}]}
  const byName = new Map();
  const add = (d, label, group) => {
    const name = d.attrs && d.attrs.name;
    if (!name) return;
    let f = byName.get(name);
    if (!f) {
      f = { name, kind: d.name, label: "", choices: [] };
      byName.set(name, f);
      fields.push(f);
    }
    if (d.name === "choice") {
      f.choices.push({ value: d.attrs.value, label: (label || "").trim() });
      if (!f.label) f.label = (group || "").trim();
    }
    else if (!f.label) f.label = (label || "").trim();
  };

  // Inline content: the label of a field is the text before it (up to an
  // earlier field), the label of a check or choice the text after it.
  const scanInline = (content, fallback) => {
    const items = Array.isArray(content) ? content : [];
    for (let i = 0; i < items.length; i++) {
      const n = items[i];
      if (n.type === "directive" && ["field", "check", "choice"].includes(n.name)) {
        let label = "";
        if (n.name === "field") {
          for (let j = i - 1; j >= 0 && !(items[j].type === "directive" && ["field", "check", "choice"].includes(items[j].name)); j--)
            label = textOf([items[j]]) + label;
        } else {
          for (let j = i + 1; j < items.length && !(items[j].type === "directive" && ["field", "check", "choice"].includes(items[j].name)); j++)
            label += textOf([items[j]]);
        }
        label = label.replace(/[:\s]+$/, "").replace(/^\s+/, "");
        add(n, label || fallback, fallback);
      } else if (n.content) {
        scanInline(n.content, fallback);
      }
    }
  };

  const walk = (blocks, heading) => {
    for (const b of blocks || []) {
      if (b.type === "heading") heading = textOf(b.content).trim();
      if (b.type === "table") {
        for (const row of [...(b.head || []), ...(b.rows || [])]) {
          const first = textOf(row.cells[0] || []).trim();
          row.cells.forEach((c, i) => scanInline(c, i > 0 ? first : heading));
        }
      } else if (Array.isArray(b.content)) {
        scanInline(b.content, heading);
      }
      for (const key of ["items", "children", "blocks"]) if (Array.isArray(b[key])) walk(b[key].flat(), heading);
    }
  };
  walk(json.body);
  return fields;
}

function csvCell(v, sep) {
  const s = v === undefined || v === null ? "" : String(v);
  return /["\n\r]/.test(s) || s.includes(sep) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * @param {{file:string, json:object}[]} docs
 * @param {{sep?:string, labels?:boolean, yesNo?:[string,string]}} opts
 */
function collect(docs, opts = {}) {
  const sep = opts.sep || ";";
  const [yes, no] = opts.yesNo || ["Ja", "Nej"];
  const columns = [];
  const seen = new Map();
  for (const d of docs) {
    for (const f of fieldsOf(d.json)) {
      if (!seen.has(f.name)) { seen.set(f.name, f); columns.push(f); }
    }
  }
  const header = ["Fil", ...columns.map((c) => (opts.labels && c.label ? c.label : c.name))];
  const rows = [header];
  const problems = [];
  for (const d of docs) {
    const values = new Map(d.json.form || []);
    const row = [d.file];
    for (const c of columns) {
      let v = values.get(c.name);
      if (c.kind === "check") v = v === "yes" ? yes : v === "no" || v === undefined ? no : v;
      else if (c.kind === "choice" && v !== undefined && opts.labels) {
        const ch = c.choices.find((x) => x.value === v);
        if (ch && ch.label) v = ch.label;
      }
      row.push(v ?? "");
    }
    rows.push(row);
  }
  const csv = "﻿" + rows.map((r) => r.map((v) => csvCell(v, sep)).join(sep)).join("\r\n") + "\r\n";
  return { csv, columns, rows, problems };
}

module.exports = { collect, fieldsOf };
