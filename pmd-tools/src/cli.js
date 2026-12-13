#!/usr/bin/env node
"use strict";
// pmd-tools — small tools around Portable Markdown (PMD 0.1).

const fs = require("fs");
const path = require("path");
const PMD = require("./pmd-core.js");
const { Hyphenator, hyphenateFile, unhyphenateFile } = require("./hyphenate");
const { md2pmd } = require("./md2pmd");
const { collect, fieldsOf } = require("./collect");
const { finishPdf } = require("./pdf-finish.js");
const { detectLang } = require("./md2pmd");
const container = require("./container");

const ROOT = path.resolve(__dirname, "..");
const HELP = `pmd-tools — værktøjer til Portable Markdown (PMD 0.1)

Brug:
  pmd-tools md2pmd <fil.md> [-o fil.pmd] [--tasks fields|text] [--lang da] [--hyphenate] [--force]
      Laver almindelig Markdown om til gyldig PMD med indlejrede fonte og billeder.
  pmd-tools hyphenate <fil.pmd> [-o ud.pmd] [--min 6] [--right 3] [--remove]
      Indsætter bløde bindestreger (dansk orddeling) i brødteksten. --remove fjerner dem igen.
  pmd-tools collect <filer eller mapper...> [-o svar.csv] [--labels] [--sep ";"]
      Samler svarene fra udfyldte PMD-formularer i én CSV-fil (åbner i Excel/Numbers).
  pmd-tools check <fil.pmd>...
      Tjekker filer med referenceimplementeringen (pmd-rs, som WebAssembly).
  pmd-tools pdf <fil.pmd> [-o fil.pdf]
      Laver en PDF.

Uden -o skrives resultatet ved siden af kilden (md2pmd, pdf) eller til standard out.`;

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-o" || a === "--out") out.out = argv[++i];
    else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      if (v !== undefined) out[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("-") && ["tasks", "lang", "min", "right", "left", "sep"].includes(k)) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

let pmdModule = null;
async function pmd() {
  if (!pmdModule) pmdModule = await PMD.load(fs.readFileSync(path.join(ROOT, "pmd.wasm")));
  return pmdModule;
}

function hyphenator(a) {
  return new Hyphenator(fs.readFileSync(path.join(ROOT, "data", "hyph_da_DK.pat"), "utf8"), {
    minLength: a.min ? Number(a.min) : undefined,
    right: a.right ? Number(a.right) : undefined,
    left: a.left ? Number(a.left) : undefined,
  });
}

function report(file, info) {
  const problems = info.problems || [];
  if (info.valid && !problems.length) return console.error(file + ": ok");
  for (const p of problems) console.error(`${file}:${p.line}: ${p.warning ? "advarsel: " : ""}${p.message} [${p.code}]`);
  if (info.valid) console.error(file + ": ok (med advarsler)");
}

function write(out, text, fallback) {
  if (out) fs.writeFileSync(out, text);
  else if (fallback) fs.writeFileSync(fallback, text);
  else process.stdout.write(text);
  return out || fallback;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = args(rest);
  if (!cmd || cmd === "help" || a.help || cmd === "--help" || cmd === "-h") return console.log(HELP);

  if (cmd === "md2pmd") {
    const input = a._[0];
    if (!input) throw new Error("angiv en Markdown-fil");
    const dir = path.dirname(path.resolve(input));
    const m = await pmd();
    let { text, warnings, report: rep } = await md2pmd(fs.readFileSync(input, "utf8"), {
      readFile: (p) => {
        const f = path.resolve(dir, p);
        return fs.existsSync(f) ? fs.readFileSync(f) : null;
      },
      fetchUrl: async (url) => {
        const r = await fetch(url);
        return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      },
      loadFont: (file) => fs.readFileSync(path.join(ROOT, "fonts", file)),
      tasks: a.tasks === "text" ? "text" : "fields",
      lang: a.lang,
      fallbackTitle: path.basename(input).replace(/\.[^.]+$/, ""),
      validate: (t) => m.open(t),
    });
    if (a.hyphenate) text = hyphenateFile(text, hyphenator(a)).text;
    for (const w of warnings) console.error("advarsel: " + w);
    const target = a.out || input.replace(/\.(md|markdown|txt)$/i, "") + ".pmd";
    if (fs.existsSync(target) && !a.force) throw new Error(target + " findes allerede. Brug -o for et andet navn eller --force for at overskrive");
    const out = write(target, text);
    const info = m.open(text);
    report(out, info);
    process.exitCode = info.valid ? 0 : 1;
    return;
  }

  if (cmd === "hyphenate") {
    const input = a._[0];
    if (!input) throw new Error("angiv en PMD-fil");
    const src = fs.readFileSync(input, "utf8");
    const text = a.remove ? unhyphenateFile(src) : hyphenateFile(src, hyphenator(a)).text;
    const m = await pmd();
    const key = (p) => p.code + ":" + p.message;
    const before = new Set((m.open(src).problems || []).map(key));
    const lang = (/^lang: *(\S+)/m.exec(src) || [])[1];
    if (!a.remove && lang && !/^(da|nb|nn|no)\b/i.test(lang))
      console.error(`advarsel: dokumentet er på '${lang}', men orddelingen er dansk`);
    const info = m.open(text);
    const added = (info.problems || []).filter((p) => !p.warning && !before.has(key(p)));
    if (added.length) {
      report(input, { ...info, problems: added });
      throw new Error("orddelingen gjorde filen ugyldig; intet er skrevet");
    }
    write(a.out, text);
    if (a.out) report(a.out, info);
    return;
  }

  if (cmd === "collect") {
    const files = [];
    for (const p of a._) {
      if (fs.statSync(p).isDirectory()) {
        for (const f of fs.readdirSync(p).sort()) if (f.endsWith(".pmd")) files.push(path.join(p, f));
      } else files.push(p);
    }
    if (!files.length) throw new Error("ingen .pmd-filer fundet");
    const m = await pmd();
    const docs = [];
    for (const f of files) {
      const info = m.open(fs.readFileSync(f));
      if (info.problems && info.problems.some((p) => !p.warning)) report(f, info);
      try { docs.push({ file: path.basename(f), json: m.json() }); }
      catch (e) { console.error(f + ": springes over (" + e.message + ")"); }
    }
    const { csv, columns } = collect(docs, { sep: a.sep, labels: !!a.labels });
    write(a.out, csv);
    console.error(`${docs.length} formularer, ${columns.length} felter` + (a.out ? " → " + a.out : ""));
    return;
  }

  if (cmd === "check") {
    const m = await pmd();
    let bad = 0;
    for (const f of a._) {
      const info = m.open(fs.readFileSync(f));
      report(f, info);
      if (!info.valid) bad++;
    }
    process.exitCode = bad ? 1 : 0;
    return;
  }

  if (cmd === "pdf") {
    const input = a._[0];
    const m = await pmd();
    const info = m.open(fs.readFileSync(input));
    if (!info.valid) { report(input, info); process.exitCode = 1; return; }
    const out = a.out || input.replace(/\.pmd$/i, "") + ".pdf";
    // Add XMP metadata, field descriptions and the rest PDF/UA needs (see pdf-finish.js).
    const src = fs.readFileSync(input, "utf8");
    let meta = container.entries(container.section(container.parse(src), "meta"));
    if (!meta.some(([k, v]) => k === "lang" && v)) meta = [...meta, ["lang", detectLang(src) || "da"]];
    const fields = fieldsOf(m.json());
    const labels = new Map(fields.map((f) => [f.name, { label: f.label || f.name, choices: f.choices }]));
    m.open(src);
    fs.writeFileSync(out, await finishPdf(m.pdf(), { meta, labels }));
    console.error("→ " + out);
    return;
  }

  throw new Error("ukendt kommando: " + cmd + "\n\n" + HELP);
}

main().catch((e) => {
  console.error("fejl: " + e.message);
  process.exitCode = 1;
});
