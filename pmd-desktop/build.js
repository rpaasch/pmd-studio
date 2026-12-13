// Puts the web app into resources/ with the Neutralino client in front of it.
// Only the globals file (which carries the one-time token) is fetched; the
// client library and host bridge are inlined. Fetching them as separate
// files made WebKitGTK request the globals twice, so the one-time token was
// spent before the page could read it.
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/../pmd-studio/dist/pmd-studio.html", "utf8");
const lib = fs.readFileSync(__dirname + "/resources/js/neutralino.js", "utf8");
const host = fs.readFileSync(__dirname + "/resources/js/host.js", "utf8");
const safe = (s) => s.replace(/<\/script/gi, "<\\/script");
const inject = '<script src="/__neutralino_globals.js"></script>\n<script>' + safe(lib) + "</script>\n<script>" + safe(host) + "</script>\n";
const i = src.indexOf("<script>window.__PMD_ASSETS");
if (i < 0) throw new Error("could not find the asset script");
fs.writeFileSync(__dirname + "/resources/index.html", src.slice(0, i) + inject + src.slice(i));
console.log("resources/index.html", (fs.statSync(__dirname + "/resources/index.html").size / 1048576).toFixed(2), "MB");
