// pmd-core.js — a thin wrapper around pmd.wasm (the pmd-web module from pmd-rs).
// Works in browsers, webviews and Node. No dependencies.
(function (root) {
  "use strict";
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  class PMD {
    constructor(instance) {
      this.e = instance.exports;
    }

    static async load(wasmBytesOrResponse) {
      let bytes = wasmBytesOrResponse;
      if (typeof Response !== "undefined" && bytes instanceof Response) {
        bytes = await bytes.arrayBuffer();
      }
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return new PMD(instance);
    }

    _write(data) {
      const bytes = typeof data === "string" ? enc.encode(data) : data;
      const ptr = this.e.pmd_input(bytes.length);
      new Uint8Array(this.e.memory.buffer, ptr, bytes.length).set(bytes);
    }
    _bytes() {
      const ptr = this.e.pmd_result();
      const len = this.e.pmd_result_len();
      return new Uint8Array(this.e.memory.buffer, ptr, len).slice();
    }
    _call(fn, ...args) {
      const ok = this.e[fn](...args);
      const bytes = this._bytes();
      if (!ok) throw new Error(dec.decode(bytes));
      return bytes;
    }
    _text(fn, ...args) {
      return dec.decode(this._call(fn, ...args));
    }

    /** Opens a file. Returns {valid, problems, pages, width, height, labels, outline, anchors, ...}. */
    open(source) {
      this._write(source);
      return JSON.parse(this._text("pmd_open"));
    }
    /** Page `i` (from 0) as a self-contained SVG string (glyphs are outlines). */
    page(i) { return this._text("pmd_page", i); }
    /** Words, links and form fields of page `i`. */
    text(i) { return JSON.parse(this._text("pmd_text", i)); }
    /** The document structure as JSON. */
    json() { return JSON.parse(this._text("pmd_json")); }
    /** The pages as PDF bytes. */
    pdf() { return this._call("pmd_pdf"); }
    /** The open file with one form field filled in. Returns the new file text. */
    fill(name, value) {
      this._write(name + "\n" + value);
      return this._text("pmd_fill");
    }
    /** The open file with every formula worked out again. */
    recalculate() { return this._text("pmd_recalculate"); }
  }

  root.PMD = PMD;
  if (typeof module !== "undefined" && module.exports) module.exports = PMD;
})(typeof globalThis !== "undefined" ? globalThis : this);
