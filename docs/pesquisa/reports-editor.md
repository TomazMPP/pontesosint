# Intelligence report editor and export pipeline for a Tauri/React OSINT app (verified 2026-12-02)

Versions and dates come from the GitHub releases API, npm and crates.io, checked on 2026-12-02.

## 1. Editors

| Editor | Current version (date) | License | Citation node (inline) | Custom blocks | Document model | Markdown | Maturity |
|---|---|---|---|---|---|---|---|
| **Tiptap v3** | v3.35.1 (2026-11-27) | MIT core, paid add-ons | Inline `atom` node, same pattern as Mention, with a React node view | `ReactNodeViewRenderer` | ProseMirror JSON, strict schema | `@tiptap/markdown` is MIT and works both ways but is in **Beta**; it has `createInline/BlockMarkdownSpec` for custom syntax | Very high; releases weekly |
| **BlockNote** | v0.57.0 (2026-10-30) | Core MPL-2.0; `xl-*` packages GPL-3.0 or commercial | `createReactInlineContentSpec` | `createReactBlockSpec` | Block JSON, built on Tiptap/ProseMirror | Import is described as **lossy**; the docs say to store JSON | Pre-1.0, 10.4k stars |
| **Lexical** | v0.54.0 (2026-12-02) | MIT | `DecoratorNode` | `DecoratorNode` | `exportJSON`/`importJSON` | `@lexical/markdown` transformers | Still pre-1.0, 390 open issues |
| **Plate** | v53.5.7 stable; v54 beta (2026-12-02) | MIT, plus a paid template on platejs.org/pricing | Slate inline void element | Slate void element | Slate JSON, very simple | `@platejs/markdown` (UNVERIFIED detail) | 54 major versions means a lot of churn; built for shadcn |
| **Milkdown** | v7.23.1 (2026-11-28) | MIT | `$node` with remark | `$node` | Markdown-first (remark AST) | Native | Medium |

**Tiptap: which parts are free.** On 2025-06-06 Tiptap open-sourced eight extensions under MIT: Details, Emoji, DragHandle, FileHandler, InvisibleCharacters, Mathematics, TableOfContents and UniqueID ([blog](https://tiptap.dev/blog/release-notes/were-open-sourcing-more-of-tiptap)). npm confirms `@tiptap/extension-unique-id`, `-table-of-contents`, `@tiptap/markdown` and `@tiptap/static-renderer` are all MIT at 3.35.1.

These remain paid ([pricing](https://tiptap.dev/pricing)):
- **Pages** (pagination, headers/footers, footnotes): Team plan and up, $149–179/month, still Beta. It has no browser-print integration; for PDF it points you to the paid Conversion service ([docs](https://tiptap.dev/docs/pages/getting-started/overview)).
- **Conversion** (PDF and DOCX export, DOCX import), Comments, Collaboration cloud and the AI Toolkit. These start on the Start plan at $49–59/month.

None of these are needed here, because we build our own pagination and export.

**BlockNote.** Business tier is $195/month (shown as 50% off $390) ([pricing](https://www.blocknotejs.org/pricing)). Its PDF exporter is now **Typst compiled to WASM**, which produces tagged PDFs that can meet PDF/UA-1. Custom blocks map to Typst markup strings. The older react-pdf exporter is **deprecated** because it produced untagged PDFs ([docs](https://www.blocknotejs.org/docs/features/export/pdf)). The WASM compiler package is about 26 MB unpacked (npm `@blocknote/xl-typst-compiler`). A maintained editor dropping react-pdf for Typst is a strong signal for which PDF engine to pick.

**Editor verdict.** Tiptap has the strongest schema, the inline atom nodes a citation needs, and MIT Markdown and static HTML rendering. BlockNote gives a Notion-like UX sooner, but it is pre-1.0, its Markdown is lossy and its useful parts are GPL. Plate is the best fit visually with shadcn, but it changes major versions very often. Lexical is still pre-1.0 and has weaker tooling for print/export. Milkdown is only right if Markdown is the canonical format, and here it is not.

## 2. PDF options

| Option | Typography | Headers, footers, page numbers | Table of contents with page numbers | Footnote-style citations | Cross-platform | Size | Effort |
|---|---|---|---|---|---|---|---|
| **(a) Webview native print** (WebView2 `ICoreWebView2_7::PrintToPdf`) | Chromium-quality text; CSS `hyphens` | Yes: `@page` margin boxes with `counter(page)`/`counter(pages)` since Chrome 131 ([Chrome blog](https://developer.chrome.com/blog/print-margins)) | No `target-counter()` in Chromium (UNVERIFIED for 2026) | No CSS footnotes (UNVERIFIED); end-notes only | **Windows only.** WebKitGTK has no public print-to-file API: [WebKit bug 212814](https://bugs.webkit.org/show_bug.cgi?id=212814) has been open since 2020 and was touched 2025-08. Tauri has no PDF API. macOS `createPDF` is not paginated (UNVERIFIED) | 0 MB | Medium: COM interop through `with_webview`; one print job at a time ([MS docs](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_7)) |
| **(b) Paged.js** | Same as the browser | Yes, margin boxes | Yes, via `target-counter` | `float: footnote` since 0.2 | Polyfills inside the webview, then still needs (a) to write the PDF | ~0.5 MB (UNVERIFIED) | Medium |
| **(c) @react-pdf/renderer** (4.9.2; packages released 2026-11-26) | Decent; has hyphenation and font registration | `fixed` elements plus `render={({pageNumber,totalPages})}` ([docs](https://react-pdf.org/docs/v4/advanced/dynamic-content)) | Not built in (UNVERIFIED) | Not built in (UNVERIFIED) | Pure JS, so works everywhere | Moderate | High: a second, parallel component tree; **untagged** PDFs |
| **(d) Typst** (crate 0.15.1, 2026-07-17; Apache-2.0) | **Best of the five**: Knuth-Plass line breaking, variable fonts in 0.15 | `set page(header:, footer:)` with `counter(page)` | `outline()` | Native `footnote` (link handling and tagging improved in 0.15) | Pure Rust, identical output on all three OSes | Typst CLI archives are 14–21 MB compressed, fonts included ([release](https://github.com/typst/typst/releases/tag/v0.15.1)); library-only size UNVERIFIED | Medium: implement a `World` or use `typst-as-lib` (0.18.0, 2026-11-17, MIT) |
| **(e) pdfmake** (0.3.15, 2026-11-20) | Basic | Header and footer functions | Yes, `toc` plus `tocItem` | Not built in (UNVERIFIED) | Pure JS | ~1–2 MB (UNVERIFIED) | Medium: a third, separate document format |

**More on (b) Paged.js.** It is effectively stale. The latest stable release is 0.4.3 from 2023-07-06, and the last npm activity was 0.5.0-beta.2 on 2024-10-04 ([npm](https://registry.npmjs.org/pagedjs)). Running headers built with `string-set` are documented as only partly working ([docs](https://pagedjs.org/documentation/)). Vivliostyle (`@vivliostyle/core` 2.47.0) is actively maintained but licensed **AGPL-3.0**.

**More on (d) Typst.**
- Since 0.14 (2025-10-24), PDFs are tagged by default, with optional PDF/UA-1 output ([blog](https://typst.app/blog/2025/typst-0.14)).
- 0.15 (2026-06-15) adds targeting several standards at once (for example PDF/UA-1 together with PDF/A-2a), multiple bibliographies per document, and `pdf.attach` for embedding files ([changelog](https://typst.app/docs/changelog/0.15.0/)).
- A repeated citation can point back to one footnote with `footnote(<label>)`.
- HTML export is maturing but is not a replacement for our web HTML. 0.15 brings minified output, MathML equations and an experimental "bundle" target.
- A Tauri Markdown editor, Inkwell, reportedly found WebView2 PrintToPdf brittle and moved to embedded Typst. This comes from a write-up I only reached through a search-result summary (the HN mirror returned 404); treat it as UNVERIFIED anecdote.

## 3. How professional intelligence reports are structured

**ICD 203** (signed 2015-01-02, technical amendment 2022-01-21; [PDF](https://archive.dni.gov/files/documents/ICD/ICD-203.pdf); text verified directly) requires reports to:
- **Use one fixed likelihood scale:**

  | Term | Range |
  |---|---|
  | almost no chance / remote | 01–05% |
  | very unlikely | 05–20% |
  | unlikely | 20–45% |
  | roughly even chance | 45–55% |
  | likely | 55–80% |
  | very likely | 80–95% |
  | almost certain(ly) | 95–99% |

- **Keep confidence separate from likelihood.** A confidence level (high/moderate/low) must **not be combined** with a likelihood term in the same sentence.
- **Separate information from assumptions and judgments**, and describe the quality and credibility of sources.

**Admiralty / NATO 6×6 code.** Source reliability is graded A–F (F means it cannot be judged). Information credibility is graded 1–6 (6 means it cannot be judged). The two are graded independently ([overview](https://en.wikipedia.org/wiki/Admiralty_code)). I only found secondary sources for this; the doctrine itself, STANAG 2511 / AJP-2.1, was not checked.

**Common report outline** (synthesized from practitioner templates):
1. Cover and handling: report ID, version, date, author, TLP marking.
2. BLUF / executive summary, one page at most.
3. Key judgments, each with a likelihood term, a separate confidence level and its basis.
4. Scope and methodology, including legal and ethical limits.
5. Subject profiles.
6. Identity-resolution table, with evidence for and against each match.
7. Timeline.
8. Link chart.
9. Alternative hypotheses, information gaps and indicators.
10. Source evaluation using Admiralty grades.
11. Appendices: source list with URL, collection date, archive copy and SHA-256; evidence register; tool log; glossary of estimative terms; chain of custody.

## Recommendation for this project

1. **Editor: Tiptap v3, MIT parts only.** Pin exact versions.
   - Use StarterKit plus the MIT extensions: UniqueID (stable block IDs), TableOfContents, DragHandle, Details, Mathematics, Table and `@tiptap/markdown`.
   - Do not buy Pages or Conversion.
   - Build the toolbar, slash menu and bubble menu from shadcn primitives.
   - Show pagination only in a preview pane, rendered by Typst (see point 4). Do not try to paginate inside the editor.

2. **Document model.** Store canonical Tiptap JSON in SQLite: a `reports` table with versioned rows (`report_versions(json, created_at, sha256)`). Plain text goes into FTS5. Custom nodes:
   - `citation`: inline atom with `{evidenceId, factId?, pinpoint, snapshotSha256}`. The chip shows `[E-42]` and its Admiralty grade; hovering opens a popover with the evidence.
   - Block atoms: `keyJudgment {likelihood: ICD203 enum, confidence: H/M/L, basisCitations[]}`, `entityCard {entityId, fields[]}`, `timeline {eventIds[]}`, `graphImage {canvasId, viewport, assetSha256}` (the React Flow canvas exported as SVG and stored in the evidence vault), and `evidenceTable {evidenceIds[], columns[]}`.
   - Blocks show live data while drafting. **Finalize** freezes them into resolved snapshots inside the version row, so the exported report is reproducible.
   - The `keyJudgment` node view enforces ICD 203: likelihood is a dropdown, and a separate confidence field rejects mixed wording.

3. **Citations.**
   - At export, a Rust resolver turns citations into ordered source records. An unresolved or retracted evidence ID **blocks export**. This is also the guard against agent-generated text inventing sources.
   - Agent drafts go in as suggestions that need approval, and the agent may only insert citation nodes for IDs that exist in the evidence store.
   - Output style: a footnote on first use, a back-reference for repeats, and a numbered "Sources" appendix with URL, `collected_at`, archive path, SHA-256, Admiralty grade and fact/claim/inference/hypothesis status.

4. **PDF: Typst embedded in Rust.** Use `typst` plus `typst-pdf` through `typst-as-lib` or a small custom `World`.
   - **Do not build Typst markup by string concatenation.** Serialize a report IR (resolved JSON) into the World as a virtual `report.json`. A fixed template (`report.typ`) loads it with `json()` and walks the node tree. Untrusted scraped text then never reaches the Typst parser, which closes the markup-injection hole. The World should expose only the virtual files and the bundled fonts: no filesystem root, no package downloads.
   - Bundle open fonts (for example Source Serif 4 and Inter).
   - Turn on PDF/A-2a together with PDF/UA-1, and `pdf.attach` an evidence manifest JSON.
   - Store the SHA-256 of the PDF in the vault.
   - For live preview, render pages with `typst-svg` or `typst-render` into the editor side panel.
   - Keep this choice even though BlockNote reached the same conclusion with WASM; native Rust avoids shipping a 26 MB WASM file.

5. **HTML.** Use `@tiptap/static-renderer` (MIT) for a single self-contained file: inlined CSS, base64 images, print CSS with `@page` margin boxes, and a sources section with anchors. As an extra, add a Windows-only "Print HTML to PDF" button through WebView2 PrintToPdf. Do not make it the main PDF path.

6. **Markdown.** Use `@tiptap/markdown` with a custom `renderMarkdown` for each node:
   - citations become GFM footnotes `[^E-42]`
   - entity cards and evidence tables become GFM tables
   - graphs become `![](assets/<sha>.svg)`
   - key judgments become blockquotes such as `**Likely (55–80%) · Moderate confidence**`

   Export a zip containing `report.md`, `assets/` and `sources.json`. Treat Markdown import as best-effort, because the Markdown extension is still Beta.

7. **Rejected options.**
   - Paged.js: stale since 2024.
   - react-pdf: untagged output, a second rendering tree, deprecated by BlockNote.
   - pdfmake: no footnotes (UNVERIFIED) and a third format to maintain.
   - Vivliostyle: AGPL-3.0, though acceptable for strictly personal use.
   - BlockNote XL under GPL is workable only if the app is never distributed outside GPL terms.

8. **Effort estimate (UNVERIFIED, my own guess).** About 1–2 weeks for the editor and custom nodes, about 1 week for the Typst template, World setup and fonts, and about 3 days each for HTML and Markdown export.