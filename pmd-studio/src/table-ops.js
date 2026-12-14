// Rows and columns of a pipe table in the Markdown source: find the table
// around a line, split a row into its cells, add and remove rows and columns.
// A row may end with an attribute block after its last pipe (`| {name=x}`),
// and a `::: table` around the table may hold one `:: column` line per
// column; both are kept in step.

const ROW = /^\s*\|/;
const DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** The cells of a row line: {cells, tail}. Escaped pipes stay in the cell. */
function split(line) {
  let s = line.trim();
  let tail = "";
  const attr = s.match(/\|\s*(\{[^{}]*\})\s*$/);
  if (attr) { tail = " " + attr[1]; s = s.slice(0, attr.index + 1); }
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; continue; }
    if (s[i] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += s[i];
  }
  cells.push(cur.trim());
  return { cells, tail };
}
function join(cells, tail = "") { return "| " + cells.join(" | ") + " |" + tail; }

/**
 * The table that line `at` (0-based) is in: {start, end, delim, cols,
 * columns: [line indexes of `:: column`]} or null.
 */
function find(lines, at) {
  if (!ROW.test(lines[at] || "")) return null;
  let start = at, end = at;
  while (start > 0 && ROW.test(lines[start - 1])) start--;
  while (end + 1 < lines.length && ROW.test(lines[end + 1])) end++;
  const delim = start + 1 <= end && DELIM.test(lines[start + 1]) ? start + 1 : -1;
  if (delim < 0) return null;
  const cols = split(lines[delim]).cells.length;
  // `:: column` lines of a `::: table` just above.
  const columns = [];
  let k = start - 1;
  while (k >= 0 && !lines[k].trim()) k--;
  const col = [];
  while (k >= 0 && /^\s*::\s+column\b/.test(lines[k])) { col.unshift(k); k--; }
  if (col.length && k >= 0 && /^\s*:{3,}\s*table\b/.test(lines[k])) columns.push(...col);
  return { start, end, delim, cols, columns };
}

/** The column the cursor is in, from its offset in the line. */
function columnAt(line, offset) {
  let n = -1;
  const s = line.slice(0, offset);
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === "|") n++;
  }
  return Math.max(0, n);
}

function fit(cells, n) { const c = cells.slice(0, n); while (c.length < n) c.push(""); return c; }

/** Adds an empty row before or after row line `row`. Returns the new row's line. */
function addRow(lines, t, row, after = true) {
  let at = after ? row + 1 : row;
  if (at <= t.delim) at = t.delim + 1; // never inside the head
  lines.splice(at, 0, join(fit([], t.cols)));
  return at;
}
function removeRow(lines, t, row) {
  if (row <= t.delim) return false; // the head stays
  lines.splice(row, 1);
  return true;
}
/** Adds an empty column before or after column `col` in every row. */
function addColumn(lines, t, col, after = true) {
  const at = after ? col + 1 : col;
  for (let i = t.start; i <= t.end; i++) {
    const { cells, tail } = split(lines[i]);
    const c = fit(cells, t.cols);
    c.splice(at, 0, i === t.delim ? "--" : i === t.start ? "Ny" : "");
    lines[i] = join(c, tail);
  }
  if (t.columns.length) {
    const line = `:: column {name=kolonne${t.columns.length + 1}}`;
    if (at >= t.columns.length) lines.splice(t.columns[t.columns.length - 1] + 1, 0, line);
    else lines.splice(t.columns[at], 0, line);
  }
  return at;
}
function removeColumn(lines, t, col) {
  if (t.cols <= 1) return false;
  for (let i = t.start; i <= t.end; i++) {
    const { cells, tail } = split(lines[i]);
    const c = fit(cells, t.cols);
    c.splice(col, 1);
    lines[i] = join(c, tail);
  }
  if (t.columns.length > col) lines.splice(t.columns[col], 1);
  return true;
}
/** Sets the text of one cell. */
function setCell(lines, row, col, text, cols) {
  const { cells, tail } = split(lines[row]);
  const c = fit(cells, Math.max(cols || 0, cells.length));
  c[col] = text.replace(/(^|[^\\])\|/g, "$1\\|");
  lines[row] = join(c, tail);
}

/** The alignment of a column: "start", "center" or "end". */
function alignOf(lines, t, col) {
  const d = split(lines[t.delim]).cells[col] || "";
  return /^:-*:$/.test(d) ? "center" : /-:$/.test(d) ? "end" : "start";
}
function setAlign(lines, t, col, a) {
  const { cells, tail } = split(lines[t.delim]);
  const c = fit(cells, t.cols);
  c[col] = a === "center" ? ":-:" : a === "end" ? "--:" : ":--";
  lines[t.delim] = join(c, tail);
}

module.exports = { alignOf, setAlign, split, join, find, columnAt, addRow, removeRow, addColumn, removeColumn, setCell };
