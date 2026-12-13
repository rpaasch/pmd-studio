// Finishing touches on the PDF that pmd-rs writes, and reading the answers
// out of PDF forms that others have filled in.
//
// pmd-rs already writes a tagged PDF: a structure tree, the document's
// language, the title shown in the window, real form fields tagged as Form
// with their widgets in the tree, links and annotations tagged, headers and
// footers marked as artifacts, and tab order by structure. What it leaves
// out, and what this adds:
//
// - XMP metadata (title, authors, language, dates, producer) with the PDF/UA
//   identification (pdfuaid:part 1). PDF/UA requires the metadata stream,
//   and the Info dictionary gets the same values.
// - A description (/TU) of each form field that a person can understand:
//   the text beside the field, such as "Navn" or "Mad: Vegetar", instead of
//   its technical name. Screen readers read /TU aloud.

import { PDFDocument, PDFName, PDFString, PDFHexString, PDFDict, PDFArray, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList } from "pdf-lib";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function xmp({ title, authors, subject, keywords, lang, created, modified }) {
  const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const li = (v) => `<rdf:li>${esc(v)}</rdf:li>`;
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(title)}</rdf:li></rdf:Alt></dc:title>
${authors.length ? `   <dc:creator><rdf:Seq>${authors.map(li).join("")}</rdf:Seq></dc:creator>\n` : ""}${subject ? `   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(subject)}</rdf:li></rdf:Alt></dc:description>\n` : ""}${lang ? `   <dc:language><rdf:Bag>${li(lang)}</rdf:Bag></dc:language>\n` : ""}${keywords.length ? `   <dc:subject><rdf:Bag>${keywords.map(li).join("")}</rdf:Bag></dc:subject>\n   <pdf:Keywords>${esc(keywords.join(", "))}</pdf:Keywords>\n` : ""}   <xmp:CreatorTool>PMD Studio</xmp:CreatorTool>
   <xmp:CreateDate>${iso(created)}</xmp:CreateDate>
   <xmp:ModifyDate>${iso(modified)}</xmp:ModifyDate>
   <xmp:MetadataDate>${iso(modified)}</xmp:MetadataDate>
   <pdf:Producer>pmd-rs (Portable Markdown) og PMD Studio</pdf:Producer>
   <pdfuaid:part>1</pdfuaid:part>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

/**
 * @param {Uint8Array} bytes  the PDF from pmd-rs
 * @param {{meta: [string,string][], labels: Map<string,{label:string, choices?:{value,label}[]}>}} p
 */
export async function finishPdf(bytes, p) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const get = (k) => (p.meta.find(([key]) => key === k) || [])[1] || "";
  const all = (k) => p.meta.filter(([key]) => key === k).map(([, v]) => v);
  const title = get("title") || "Dokument";
  const now = new Date();
  const dated = /^\d{4}-\d{2}-\d{2}/.test(get("date")) ? new Date(get("date").length === 10 ? get("date") + "T12:00:00Z" : get("date")) : now;
  const created = isNaN(dated) ? now : dated;

  // Info dictionary (kept in step with the XMP)
  doc.setTitle(title, { showInWindowTitleBar: true });
  if (all("author").length) doc.setAuthor(all("author").join(", "));
  if (get("subject")) doc.setSubject(get("subject"));
  if (all("keyword").length) doc.setKeywords(all("keyword"));
  doc.setCreator("PMD Studio");
  doc.setProducer("pmd-rs (Portable Markdown) og PMD Studio");
  doc.setCreationDate(created);
  doc.setModificationDate(now);
  if (get("lang")) doc.setLanguage(get("lang"));

  // XMP metadata stream on the catalog
  const xml = xmp({ title, authors: all("author"), subject: get("subject"), keywords: all("keyword"), lang: get("lang"), created, modified: now });
  const stream = doc.context.stream(new TextEncoder().encode(xml), { Type: "Metadata", Subtype: "XML" });
  doc.catalog.set(PDFName.of("Metadata"), doc.context.register(stream));
  doc.catalog.set(PDFName.of("MarkInfo"), doc.context.obj({ Marked: true }));

  // PDF/UA: every annotation other than a form widget needs a text
  // alternative in /Contents. A comment that only highlights has none.
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i, PDFDict);
      const sub = a.lookup(PDFName.of("Subtype"));
      if (!(sub instanceof PDFName) || sub.decodeText() === "Widget") continue;
      const c = a.lookup(PDFName.of("Contents"));
      const has = (c instanceof PDFString || c instanceof PDFHexString) && c.decodeText().trim();
      if (has) continue;
      const kind = sub.decodeText();
      const who = a.lookup(PDFName.of("T"));
      const by = who instanceof PDFString || who instanceof PDFHexString ? " af " + who.decodeText() : "";
      const alt = kind === "Highlight" ? "Markering" + by : kind === "Link" ? "Link" : "Kommentar" + by;
      a.set(PDFName.of("Contents"), PDFHexString.fromText(alt));
    }
  }

  // PDF/UA (7.4.2): heading levels must not skip. A document that goes from
  // a level 1 heading to a level 3 one gets its tags moved up a level here;
  // the page looks the same. The Tjek tab tells the writer about it too.
  const root = doc.catalog.lookupMaybe(PDFName.of("StructTreeRoot"), PDFDict);
  if (root) {
    let prev = 0;
    const visit = (node, depth) => {
      if (depth > 200) return;
      if (node instanceof PDFArray) { for (let i = 0; i < node.size(); i++) visit(node.lookup(i), depth + 1); return; }
      if (!(node instanceof PDFDict)) return;
      const tag = node.lookup(PDFName.of("S"));
      const m = tag instanceof PDFName && /^H([1-6])$/.exec(tag.decodeText());
      if (m) {
        let level = Number(m[1]);
        if (level > prev + 1) { level = prev + 1; node.set(PDFName.of("S"), PDFName.of("H" + level)); }
        prev = level;
      }
      const k = node.lookup(PDFName.of("K"));
      if (k && (k instanceof PDFArray || (k instanceof PDFDict && !k.lookup(PDFName.of("Type"))))) visit(k, depth + 1);
    };
    visit(root.lookup(PDFName.of("K")), 0);
  }

  // Field descriptions
  const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (acro) {
    acro.delete(PDFName.of("NeedAppearances"));
    const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray);
    const text = (o) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : null);
    const walk = (arr) => {
      if (!arr) return;
      for (let i = 0; i < arr.size(); i++) {
        const f = arr.lookup(i, PDFDict);
        const name = text(f.lookup(PDFName.of("T")));
        const info = name && p.labels.get(name);
        if (info && info.label) {
          f.set(PDFName.of("TU"), PDFHexString.fromText(info.label));
          // The widgets of a group of choices each get "Question: option".
          const kids = f.lookupMaybe(PDFName.of("Kids"), PDFArray);
          if (kids && info.choices && info.choices.length) {
            for (let k = 0; k < kids.size(); k++) {
              const w = kids.lookup(k, PDFDict);
              const ap = w.lookupMaybe(PDFName.of("AP"), PDFDict);
              const n = ap && ap.lookupMaybe(PDFName.of("N"), PDFDict);
              const on = n && n.keys().map((x) => x.decodeText()).find((x) => x !== "Off");
              const choice = on && info.choices.find((c) => c.value === on);
              if (choice) w.set(PDFName.of("TU"), PDFHexString.fromText(info.label + ": " + (choice.label || choice.value)));
            }
          }
        }
        walk(f.lookupMaybe(PDFName.of("Kids"), PDFArray) && !f.lookup(PDFName.of("FT")) ? f.lookupMaybe(PDFName.of("Kids"), PDFArray) : null);
      }
    };
    walk(fields);
  }
  return doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

/**
 * The answers in a filled-in PDF form, as [name, value] pairs in PMD's form:
 * text as written, a ticked box as "yes" or "no", a choice as its value.
 */
export async function readPdfForm(bytes) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const form = doc.getForm();
  const out = [];
  for (const f of form.getFields()) {
    const name = f.getName();
    try {
      if (f instanceof PDFTextField) { const v = f.getText(); if (v) out.push([name, v.replace(/\s*\n\s*/g, " ")]); }
      else if (f instanceof PDFCheckBox) out.push([name, f.isChecked() ? "yes" : "no"]);
      else if (f instanceof PDFRadioGroup) {
        let v = f.getSelected();
        if (!v) {
          // Some programs set only the group's /V: read it directly.
          const raw = f.acroField.dict.lookup(PDFName.of("V"));
          let t = raw instanceof PDFName ? raw.decodeText() : raw instanceof PDFString || raw instanceof PDFHexString ? raw.decodeText() : null;
          if (t) t = t.replace(/^\//, "");
          if (t && t !== "Off") v = t;
        }
        if (v) out.push([name, v]);
      }
      else if (f instanceof PDFDropdown || f instanceof PDFOptionList) { const v = f.getSelected(); if (v && v.length) out.push([name, v.join(", ")]); }
    } catch (e) { /* a field the library cannot read is left empty */ }
  }
  return out;
}
