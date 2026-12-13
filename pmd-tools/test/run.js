"use strict";
// Small end-to-end tests. Run: npm test
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const PMD = require("../src/pmd-core.js");
const { md2pmd } = require("../src/md2pmd");
const { Hyphenator, hyphenateFile, unhyphenateFile, SHY } = require("../src/hyphenate");
const { collect } = require("../src/collect");

const root = path.join(__dirname, "..");
const fx = path.join(__dirname, "fixtures");
let n = 0;
const ok = (name) => { n++; console.log("  ✓ " + name); };

(async () => {
  const pmd = await PMD.load(fs.readFileSync(path.join(root, "pmd.wasm")));
  const h = new Hyphenator(fs.readFileSync(path.join(root, "data/hyph_da_DK.pat"), "utf8"));
  const conv = (md, extra = {}) =>
    md2pmd(md, {
      readFile: (p) => (fs.existsSync(path.join(fx, p)) ? fs.readFileSync(path.join(fx, p)) : null),
      loadFont: (f) => fs.readFileSync(path.join(root, "fonts", f)),
      validate: (t) => pmd.open(t),
      ...extra,
    });

  // Hyphenation
  assert.strictEqual(h.word("arbejdsmiljørepræsentant").split(SHY).join("-"), "ar-bejds-mil-jø-re-præ-sen-tant");
  assert.ok(!h.word("sygefraværssamtale").split(SHY).includes("s"), "no one-letter pieces");
  assert.strictEqual(h.word("skole"), "skole", "short words stay whole");
  ok("dansk orddeling");

  // The full test document converts to a valid, laid-out file.
  const r = await conv(fs.readFileSync(path.join(fx, "test.md"), "utf8"));
  const info = pmd.open(r.text);
  assert.ok(info.valid, JSON.stringify(info.problems));
  assert.ok(r.text.includes("{#beslutninger}") && r.text.includes("](#beslutninger)"), "anchor links get heading ids");
  assert.ok(r.text.includes("%PMD:asset logo image/png base64"), "local image embedded");
  assert.ok(/task-1: yes/.test(r.text), "task list becomes form fields");
  ok("md2pmd: testdokument");

  // Line starts that would start another block are escaped.
  // Each of these is one paragraph in Markdown and must stay one in PMD.
  for (const md of ["a\n2. b", "a\n| b", "a\n::: b", "a\n:: b", "%PMD:end", "a\n---x", ":x[y]{z}", "1\\. a", "\\- a", "a *b", "x {#y}", "\\# a"]) {
    const t = (await conv(md)).text;
    const i = pmd.open(t);
    assert.ok(i.valid, md + " → " + JSON.stringify(i.problems));
    const j = pmd.json();
    assert.strictEqual(j.body.length, 1, md + " → one block, got " + JSON.stringify(j.body).slice(0, 200));
  }
  ok("md2pmd: escaping");

  // Hyphenating a valid file keeps it valid, and removing gives the original back.
  const hy = hyphenateFile(r.text, h).text;
  assert.ok(pmd.open(hy).valid);
  assert.strictEqual(unhyphenateFile(hy), r.text.replaceAll(SHY, ""));
  for (const f of ["article", "invoice", "form", "report"]) {
    const src = path.join(root, "..", "ext", "spec", "samples", f + ".pmd");
    if (!fs.existsSync(src)) continue;
    assert.ok(pmd.open(hyphenateFile(fs.readFileSync(src, "utf8"), h).text).valid, f);
  }
  ok("orddeling bevarer gyldighed");

  // Collecting forms
  const docs = fs.readdirSync(path.join(fx, "svar")).sort().map((f) => {
    pmd.open(fs.readFileSync(path.join(fx, "svar", f)));
    return { file: f, json: pmd.json() };
  });
  const c = collect(docs, { labels: true });
  assert.strictEqual(c.rows.length, 4);
  assert.ok(c.csv.includes('"Rungstedlund; ""skrivestue"""'));
  ok("collect");
  console.log("\nAlle " + n + " test bestået.");
})().catch((e) => { console.error(e); process.exit(1); });
