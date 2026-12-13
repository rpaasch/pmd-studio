// PMD Studio as a desktop app (Windows, macOS, Linux) on Neutralinojs.
// Implements window.PMDHost for the web app: real file dialogs, saving in
// place, opening links in the system browser, and a file given on the
// command line (dragged onto the program, or "Open with").
(function () {
  "use strict";
  Neutralino.init();
  // The window opens at 1280 × 820. On a smaller screen (a small laptop, or
  // large scaling) that would put the title bar or the toolbar off screen,
  // so fill the screen instead.
  if (screen.availWidth < 1300 || screen.availHeight < 860) Neutralino.window.maximize().catch(() => {});
  const base = (p) => p.split(/[\\/]/).pop();
  const ensureExt = (p, ext) => (new RegExp("\\." + ext + "$", "i").test(p) ? p : p + "." + ext);
  const dirOf = (p) => (p && /[\\/]/.test(p) ? p.replace(/[\\/][^\\/]*$/, "") : "");
  const sep = window.NL_OS === "Windows" ? "\\" : "/";
  let lastDir = "";

  // Full path for a suggested file name, in the folder last used (or Documents),
  // so the dialog opens there with the name filled in.
  async function suggest(name) {
    // macOS draws the dialog with AppleScript, which takes either a folder or
    // a name, and would put a whole path into the name field.
    if (window.NL_OS === "Darwin") return name;
    let dir = lastDir;
    if (!dir) { try { dir = await Neutralino.os.getPath("documents"); } catch { dir = ""; } }
    return dir ? dir + sep + name : name;
  }

  // On Linux the dialogs are drawn by zenity or kdialog. Without either, they
  // return nothing at once, which would look like a button that does nothing.
  async function dialog(run) {
    const t = Date.now();
    const r = await run();
    const empty = !r || (Array.isArray(r) && !r.length);
    if (empty && window.NL_OS === "Linux" && Date.now() - t < 250)
      throw new Error("fil-dialogen kunne ikke vises. Installer pakken zenity (fx sudo apt install zenity) og prøv igen.");
    if (!empty) lastDir = dirOf(Array.isArray(r) ? r[0] : r) || lastDir;
    return r;
  }

  window.PMDHost = {
    name: "desktop",
    title: "PMD Studio",

    async open() {
      const r = await dialog(async () => Neutralino.os.showOpenDialog("Åbn dokument", {
        defaultPath: lastDir || undefined,
        filters: [{ name: "Portable Markdown og Markdown", extensions: ["pmd", "md", "markdown"] }, { name: "Alle filer", extensions: ["*"] }],
      }));
      if (!r || !r.length) return null;
      return { name: base(r[0]), text: await Neutralino.filesystem.readFile(r[0]), ref: r[0] };
    },

    async save({ ref, name, text, as }) {
      let path = ref;
      if (!path || as) {
        const def = path && window.NL_OS !== "Darwin" ? path : await suggest(name);
        path = await dialog(async () => Neutralino.os.showSaveDialog("Gem dokument", {
          defaultPath: def, filters: [{ name: "Portable Markdown", extensions: ["pmd"] }],
        }));
        if (!path) return null;
        path = ensureExt(path, "pmd");
      }
      await Neutralino.filesystem.writeFile(path, text);
      return { ref: path, name: base(path) };
    },

    async export({ name, data }) {
      const ext = (name.split(".").pop() || "").toLowerCase();
      const def = await suggest(name);
      let path = await dialog(async () => Neutralino.os.showSaveDialog("Gem en kopi", {
        defaultPath: def, filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      }));
      if (!path) return null;
      path = ensureExt(path, ext);
      if (typeof data === "string") await Neutralino.filesystem.writeFile(path, data);
      else await Neutralino.filesystem.writeBinaryFile(path, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      return base(path);
    },

    openLink(url) {
      if (/^(https?:|mailto:|tel:)/i.test(url)) Neutralino.os.open(url);
    },

    setTitle(t) { Neutralino.window.setTitle(t).catch(() => {}); },

    // A .pmd or .md file given on the command line.
    async initial() {
      const args = (window.NL_ARGS || []).slice(1).filter((a) => !a.startsWith("--") && /\.(pmd|md|markdown)$/i.test(a));
      if (!args.length) return null;
      try {
        const text = await Neutralino.filesystem.readFile(args[0]);
        lastDir = dirOf(args[0]);
        return { name: base(args[0]), text, ref: args[0] };
      }
      catch { return null; }
    },
  };

  // Ask before closing with unsaved changes.
  Neutralino.events.on("windowClose", async () => {
    const ok = window.pmdHostCanClose ? await window.pmdHostCanClose() : true;
    if (ok) Neutralino.app.exit();
  });
})();
