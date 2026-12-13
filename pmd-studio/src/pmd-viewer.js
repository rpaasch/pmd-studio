// pmd-viewer.js — renders a PMD file as pages, with a selectable text layer,
// clickable links and live form fields. Needs pmd-core.js (global PMD).
//
//   const pmd = await PMD.load(await fetch("pmd.wasm"));
//   const view = PMDViewer.mount(element, pmd, sourceText, {
//     onChange(newSource) { ... },   // a form field was changed (optional)
//     onOpenLink(url) { ... },       // an external link was clicked (optional)
//   });
//   view.update(newSourceText);
(function (root) {
  "use strict";

  const CSS = `
.pmdv { --pmdv-bg:#e9e9ec; --pmdv-fg:#1d1d1f; font:13px/1.4 -apple-system,system-ui,sans-serif; color:var(--pmdv-fg); background:var(--pmdv-bg); min-height:100%; }
@media (prefers-color-scheme: dark) { .pmdv { --pmdv-bg:#1e1e20; --pmdv-fg:#e8e8ea; } }
.pmdv-bar { position:sticky; top:0; z-index:5; display:flex; gap:12px; align-items:center; padding:6px 12px; background:color-mix(in srgb, var(--pmdv-bg) 88%, transparent); backdrop-filter:blur(8px); border-bottom:1px solid color-mix(in srgb, var(--pmdv-fg) 12%, transparent); }
.pmdv-title { font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:1; }
.pmdv-bar button { font:inherit; padding:2px 8px; border-radius:5px; border:1px solid color-mix(in srgb, var(--pmdv-fg) 25%, transparent); background:transparent; color:inherit; cursor:pointer; }
.pmdv-status { opacity:.7; white-space:nowrap; }
.pmdv-problems { margin:12px auto; max-width:760px; padding:10px 14px; border-radius:8px; background:#fdecea; color:#611a15; }
.pmdv-problems.warn { background:#fff4e5; color:#663c00; }
.pmdv-problems code { font:12px ui-monospace,Menlo,monospace; }
.pmdv-pages { display:flex; flex-direction:column; align-items:center; gap:16px; padding:16px; }
.pmdv-page { position:relative; background:#fff; box-shadow:0 1px 3px rgba(0,0,0,.18),0 4px 16px rgba(0,0,0,.08); }
.pmdv-page > svg { display:block; width:100%; height:100%; }
.pmdv-label { position:absolute; bottom:-15px; right:0; font-size:11px; opacity:.55; color:var(--pmdv-fg); }
.pmdv-text { position:absolute; inset:0; }
.pmdv-text span { position:absolute; white-space:pre; color:transparent; line-height:1; transform-origin:0 0; cursor:text; }
.pmdv-text span::selection { background:rgba(0,110,255,.28); color:transparent; }
.pmdv-link { position:absolute; cursor:pointer; }
.pmdv-link:hover { background:rgba(0,110,255,.10); border-radius:2px; }
.pmdv-field { position:absolute; box-sizing:border-box; margin:0; border:0; border-bottom:1px solid #8a8f99; border-radius:0; background:linear-gradient(rgba(0,110,255,.07),rgba(0,110,255,.07)),#fff; font-family:Georgia,"Noto Serif",serif; color:#000; padding:0 3px; outline:none; }
.pmdv-field:focus { background:linear-gradient(rgba(0,110,255,.16),rgba(0,110,255,.16)),#fff; }
input.pmdv-field[type=checkbox], input.pmdv-field[type=radio] { appearance:none; -webkit-appearance:none; background:#fff; border:1px solid #444; cursor:pointer; display:grid; place-items:center; padding:0; }
input.pmdv-field[type=checkbox]:checked::after { content:""; width:60%; height:30%; border-left:1.5px solid #000; border-bottom:1.5px solid #000; transform:translateY(-20%) rotate(-45deg); }
input.pmdv-field[type=radio]:checked::after { content:""; width:56%; height:56%; background:#000; }
`;

  function el(tag, cls, parent) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  }

  function injectCSS() {
    if (document.getElementById("pmdv-style")) return;
    const s = document.createElement("style");
    s.id = "pmdv-style";
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function mount(container, pmd, source, opts) {
    opts = opts || {};
    injectCSS();
    container.innerHTML = "";
    const rootEl = el("div", "pmdv", container);
    const bar = el("div", "pmdv-bar", rootEl);
    const title = el("div", "pmdv-title", bar);
    const status = el("div", "pmdv-status", bar);
    const zoomOut = el("button", "", bar); zoomOut.textContent = "−"; zoomOut.title = "Zoom ud";
    const zoomFit = el("button", "", bar); zoomFit.textContent = "Bredde"; zoomFit.title = "Tilpas bredde";
    const zoomIn = el("button", "", bar); zoomIn.textContent = "+"; zoomIn.title = "Zoom ind";
    const pdfBtn = el("button", "", bar); pdfBtn.textContent = "PDF"; pdfBtn.title = "Gem som PDF";
    if (opts.hideToolbar) bar.style.display = "none";
    const problemsEl = el("div", "", rootEl);
    const pagesEl = el("div", "pmdv-pages", rootEl);

    let info = null;
    let current = source;
    let zoom = null; // null = fit width
    const pageEls = [];

    function scale() {
      if (!info) return 1;
      if (zoom) return zoom;
      const avail = Math.max(200, (pagesEl.clientWidth || container.clientWidth || 800) - 32);
      return Math.min(avail / info.width, 2.0);
    }

    function layoutPages() {
      if (!info || !info.valid) return;
      const s = scale();
      for (const p of pageEls) {
        p.style.width = info.width * s + "px";
        p.style.height = info.height * s + "px";
        p.querySelectorAll("[data-pt]").forEach((n) => {
          const [x, y, w, h, fs] = n.dataset.pt.split(",").map(Number);
          n.style.left = x * s + "px";
          n.style.top = y * s + "px";
          if (w) n.style.width = w * s + "px";
          if (h) n.style.height = h * s + "px";
          if (fs) n.style.fontSize = fs * s + "px";
        });
      }
      for (const p of pageEls) {
        p.querySelectorAll(".pmdv-text span[data-span]").forEach((n) => {
          const [dx, start] = n.dataset.span.split(",").map(Number);
          if (!start || !n.firstChild) return;
          const r = document.createRange();
          r.setStart(n.firstChild, start); r.setEnd(n.firstChild, start + 1);
          const measured = r.getBoundingClientRect().left - n.getBoundingClientRect().left;
          n.style.transform = "";
          if (measured > 0) n.style.transform = "scaleX(" + (dx * s) / measured + ")";
        });
      }
      status.textContent = info.pages + (info.pages === 1 ? " side" : " sider") + " · " + Math.round(s * 100) + " %";
    }

    function goToAnchor(id) {
      const a = info && info.anchors && info.anchors[id];
      if (!a) return;
      const [page, y] = a;
      const p = pageEls[page];
      const scroller = opts.scroller || window;
      if (p) scroller.scrollTo({ top: p.offsetTop + y * scale() - 60, behavior: "smooth" });
    }

    function render(src) {
      const scroller = opts.scroller || document.scrollingElement;
      const keep = scroller ? scroller.scrollTop : 0;
      pagesEl.style.minHeight = pagesEl.offsetHeight + "px";
      try { renderInner(src); } finally {
        pagesEl.style.minHeight = "";
        if (scroller) scroller.scrollTop = keep;
      }
    }
    function renderInner(src) {
      current = src;
      info = pmd.open(src);
      title.textContent = info.title || "Uden titel";
      problemsEl.innerHTML = "";
      pagesEl.innerHTML = "";
      pageEls.length = 0;

      const errors = (info.problems || []).filter((p) => !p.warning);
      const warnings = (info.problems || []).filter((p) => p.warning);
      for (const [list, cls, head] of [[errors, "pmdv-problems", "Filen er ikke gyldig PMD"], [warnings, "pmdv-problems warn", "Advarsler"]]) {
        if (!list.length || opts.hideProblems) continue;
        const box = el("div", cls, problemsEl);
        el("strong", "", box).textContent = head;
        const ul = el("ul", "", box);
        for (const p of list) {
          const li = el("li", "", ul);
          li.innerHTML = "";
          li.append("Linje " + p.line + ": " + p.message + " ");
          el("code", "", li).textContent = p.code;
        }
      }
      if (!info.valid) { status.textContent = "Ugyldig"; return; }

      for (let i = 0; i < info.pages; i++) {
        const page = el("div", "pmdv-page", pagesEl);
        page.dataset.index = i;
        page.innerHTML = pmd.page(i);
        page.setAttribute("role", "region");
        page.setAttribute("aria-label", "Side " + (info.labels[i] || i + 1) + " af " + info.pages);
        const svg = page.querySelector("svg");
        if (svg) svg.setAttribute("aria-hidden", "true");
        el("div", "pmdv-label", page).textContent = info.labels[i] || String(i + 1);
        const layer = el("div", "pmdv-text", page);
        const t = pmd.text(i);
        // Words: [face, x, baseline, size, text]. Words that sit on one line
        // and close together become one span, so copied text has spaces, not
        // line breaks. Each span is stretched to match the page afterwards.
        let group = null;
        const flush = () => {
          if (!group) return;
          const s = el("span", "", layer);
          s.textContent = group.words.map((w) => w[4]).join(" ") + "\n";
          s.dataset.pt = [group.x, group.base - group.size * 0.82, 0, 0, group.size].join(",");
          s.dataset.span = (group.lastX - group.x) + "," + (group.words.length > 1 ? group.lastStart : 0);
          group = null;
        };
        for (const w of t.words) {
          const [, x, base, size, text] = w;
          if (group && Math.abs(group.base - base) < 0.5 && group.size === size &&
              x > group.lastX && x - group.lastX < group.lastText.length * size * 0.62 + size * 1.2) {
            group.lastStart = group.words.map((v) => v[4]).join(" ").length + 1;
            group.words.push(w); group.lastX = x; group.lastText = text;
          } else {
            flush();
            group = { x, base, size, words: [w], lastX: x, lastText: text, lastStart: 0 };
          }
        }
        flush();
        // Links: [target, x, y, w, h]
        for (const [target, x, y, w, h] of t.links) {
          // Only web, mail and phone links are followed; anything else (such as
          // javascript:) is shown but does nothing.
          const safe = /^(https?:|mailto:|tel:)/i.test(target);
          const a = el("a", "pmdv-link", page);
          a.title = target;
          a.setAttribute("aria-hidden", "true");
          a.tabIndex = -1;
          a.dataset.pt = [x, y, w, h, 0].join(",");
          if (target.startsWith("#")) {
            a.href = target;
            a.addEventListener("click", (e) => { e.preventDefault(); goToAnchor(target.slice(1)); });
          } else if (safe) {
            a.href = target;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            if (opts.onOpenLink) a.addEventListener("click", (e) => { e.preventDefault(); opts.onOpenLink(target); });
          } else {
            a.style.cursor = "not-allowed";
          }
        }
        // Fields: [name, kind, choiceValue, formValue, x, y, w, h, face, size]
        for (const [name, kind, choice, value, x, y, w, h, , size] of t.fields) {
          let input;
          if (kind === "field") {
            input = el("input", "pmdv-field", page);
            input.type = "text";
            input.value = value || "";
            input.addEventListener("change", () => change(name, input.value));
          } else if (kind === "check") {
            input = el("input", "pmdv-field", page);
            input.type = "checkbox";
            input.checked = value === "yes";
            input.addEventListener("change", () => change(name, input.checked ? "yes" : "no"));
          } else {
            input = el("input", "pmdv-field", page);
            input.type = "radio";
            input.name = "pmdv-" + name;
            input.checked = value === choice;
            input.addEventListener("change", () => input.checked && change(name, choice));
          }
          const label = opts.fieldLabel ? opts.fieldLabel(name) : name;
          input.setAttribute("aria-label", kind === "choice" ? label + ": " + choice : label);
          input.title = label;
          input.dataset.name = name;
          if (opts.readOnly) input.disabled = true;
          input.dataset.pt = [x, y, w, h, size].join(",");
        }
        pageEls.push(page);
      }
      layoutPages();
    }

    function change(name, value) {
      try {
        pmd.open(current);
        const next = pmd.fill(name, value);
        current = next;
        pmd.open(next); // keep the module's open file in step
        if (opts.onChange) opts.onChange(next);
      } catch (err) {
        console.error(err);
      }
    }

    zoomIn.onclick = () => { zoom = scale() * 1.2; layoutPages(); };
    zoomOut.onclick = () => { zoom = scale() / 1.2; layoutPages(); };
    zoomFit.onclick = () => { zoom = null; layoutPages(); };
    pdfBtn.onclick = () => {
      try {
        const bytes = pmd.pdf();
        if (opts.onPDF) return opts.onPDF(bytes);
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = (info.title || "document").replace(/[^\p{L}\p{N} ._-]/gu, "") + ".pdf";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) { alert(err.message); }
    };
    if (opts.hidePDF) pdfBtn.style.display = "none";

    let resizeTimer;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => zoom === null && info && info.valid && layoutPages(), 80);
    };
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(onResize).observe(container);
    else window.addEventListener("resize", onResize);

    render(source);
    return {
      update(src) { if (src !== current) render(src); },
      source() { return current; },
      info() { return info; },
      goTo: goToAnchor,
      scrollToPage(i) { const p = pageEls[i]; const sc = opts.scroller || window; if (p) sc.scrollTo({ top: p.offsetTop - 50 }); },
    };
  }

  root.PMDViewer = { mount };
})(typeof globalThis !== "undefined" ? globalThis : this);
