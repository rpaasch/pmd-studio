// Builds one self-contained HTML file: dist/pmd-studio.html
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const esbuild = require("esbuild");
const tools = path.join(__dirname, "..", "pmd-tools");

const gz = (buf) => zlib.gzipSync(buf, { level: 9 }).toString("base64");
const fonts = {};
for (const f of fs.readdirSync(path.join(tools, "fonts"))) if (f.endsWith(".ttf")) fonts[f] = gz(fs.readFileSync(path.join(tools, "fonts", f)));
const assets = {
  wasm: gz(fs.readFileSync(path.join(tools, "pmd.wasm"))),
  fonts,
  patterns: fs.readFileSync(path.join(tools, "data", "hyph_da_DK.pat"), "utf8"),
};

const version = fs.readFileSync(path.join(__dirname, "..", "VERSION"), "utf8").trim();
const js = esbuild.buildSync({
  entryPoints: [path.join(__dirname, "src/app.js")],
  bundle: true, minify: true, format: "iife", target: ["chrome110", "safari16.4", "firefox115"],
  write: false, legalComments: "none",
  define: { __PMD_VERSION__: JSON.stringify(version) },
}).outputFiles[0].text;

const notice = `/* PMD Studio ${version}. MIT License, (c) 2026 Rasmus Paasch (@rpaasch), https://github.com/rpaasch/pmd-studio.
   Includes pmd-rs (MIT, (c) 2026 Gianluca Esposito), CodeMirror (MIT), micromark/mdast (MIT),
   Noto Serif and Noto Sans Mono (SIL OFL 1.1, (c) 2022 The Noto Project Authors),
   and Danish hyphenation patterns (LGPL, Frank Jensen, Preben Randhol, Jeppe Bundsgaard). */\n`;
const safe = (s) => s.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
let html = fs.readFileSync(path.join(__dirname, "src/index.html"), "utf8");
html = html.replaceAll("@VERSION@", version);
html = html.replace("/*CSS*/", () => fs.readFileSync(path.join(__dirname, "src/style.css"), "utf8"));
html = html.replace("/*ASSETS*/", () => safe(JSON.stringify(assets)));
html = html.replace("/*JS*/", () => notice + safe(js));
fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "dist/pmd-studio.html"), html);
console.log("dist/pmd-studio.html", (html.length / 1024 / 1024).toFixed(2), "MB");
