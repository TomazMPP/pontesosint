/** One self-contained HTML file: embedded CSS, images as `data:`, no script. */
import { STATUS_LABEL } from "@/domain/model";
import { webUrl } from "./doc";
import { coverFields, type IRBlock, type IRInline, type IRTable, type ReportIR, type TextMark } from "./ir";

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

const CSS = `
:root { color-scheme: light; }
body { margin: 0 auto; max-width: 46rem; padding: 2.5rem 1.25rem; font: 1rem/1.6 "Source Serif 4", Georgia, serif; color: #1d1d20; background: #fff; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6, th, dt, .cover, .status, .draft { font-family: Inter, "Segoe UI", system-ui, sans-serif; }
h1 { font-size: 1.9rem; line-height: 1.2; letter-spacing: -0.02em; }
h2 { margin-top: 2.5rem; font-size: 1.3rem; letter-spacing: -0.01em; }
h3 { font-size: 1.05rem; }
a { color: #23409a; }
table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
th, td { padding: 0.35rem 0.5rem; border-bottom: 1px solid #dcdce0; text-align: left; vertical-align: top; }
blockquote { margin: 0; padding-left: 1rem; border-left: 3px solid #dcdce0; }
pre { white-space: pre-wrap; font-size: 0.85rem; }
img { max-width: 100%; }
figure { margin: 1.5rem 0; }
figcaption, .cover, dl, .notes { font-size: 0.85rem; color: #4a4a50; }
dl { display: grid; grid-template-columns: 9rem 1fr; gap: 0.2rem 0.75rem; }
dd { margin: 0; }
.judgment { margin: 1rem 0; padding: 0.75rem 1rem; border: 1px solid #dcdce0; border-radius: 6px; }
.judgment p { margin: 0.25rem 0; }
.status { white-space: nowrap; font-size: 0.8rem; }
.status::before { content: ""; display: inline-block; box-sizing: border-box; width: 0.65em; height: 0.65em; margin-right: 0.35em; border: 1.5px solid currentColor; }
.fact::before { background: currentColor; }
.inference::before { border-style: dashed; }
.hypothesis::before { background: repeating-linear-gradient(45deg, currentColor 0 1px, transparent 1px 3px); }
.draft { position: sticky; top: 0; padding: 0.35rem; text-align: center; font-weight: 600; letter-spacing: 0.15em; color: #8a1f11; background: #fdeceA; }
@media print { body { padding: 0; } .draft { position: fixed; left: 0; right: 0; } h2, h3, tr, figure, .judgment { break-inside: avoid; } h2, h3 { break-after: avoid; } }
`;

const TAG: Record<TextMark, string> = { bold: "strong", italic: "em", strike: "s", underline: "u", code: "code" };

function link(href: string): string {
  const url = escapeHtml(href);
  return `<a href="${url}" rel="noopener noreferrer nofollow">${url}</a>`;
}

function inline(node: IRInline): string {
  switch (node.type) {
    case "break":
      return "<br>";
    case "status":
      return `<span class="status ${node.status}">${STATUS_LABEL[node.status]}</span>`;
    case "ref": {
      const anchor = node.first ? ` id="cite-${node.n}"` : "";
      const note = node.first ? `<sup><a href="#note-${node.n}">${node.n}</a></sup>` : "";
      const locator = node.locator ? ` (${escapeHtml(node.locator)})` : "";
      return `<a href="#source-${node.n}"${anchor}>[E-${node.n}]</a>${note}${locator}`;
    }
    case "text": {
      const text = node.marks.reduce((out, m) => `<${TAG[m]}>${out}</${TAG[m]}>`, escapeHtml(node.text));
      const url = webUrl(node.href);
      if (!url) return text;
      return node.text === url ? link(url) : `${text} (${link(url)})`;
    }
  }
}

function inlines(nodes: IRInline[]): string {
  return nodes.map(inline).join("");
}

function table(t: IRTable): string {
  const head = t.headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("");
  const rows = t.rows.map((row) => `<tr>${row.map((cell) => `<td>${inlines(cell)}</td>`).join("")}</tr>`);
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows.join("\n")}</tbody></table>`;
}

/** PNG in the vault, in base64. */
export type ReportImages = ReadonlyMap<string, string>;

function block(node: IRBlock, images: ReportImages): string {
  switch (node.type) {
    case "paragraph":
      return `<p>${inlines(node.inlines)}</p>`;
    case "heading": {
      // Levels 1 and 2 belong to the title and the sections.
      const tag = `h${Math.min(6, node.level + 2)}`;
      return `<${tag}>${inlines(node.inlines)}</${tag}>`;
    }
    case "list": {
      const items = node.items.map((item) => `<li>${blocks(item, images)}</li>`).join("\n");
      return node.ordered ? `<ol start="${node.start}">${items}</ol>` : `<ul>${items}</ul>`;
    }
    case "quote":
      return `<blockquote>${blocks(node.blocks, images)}</blockquote>`;
    case "code":
      return `<pre><code>${escapeHtml(node.text)}</code></pre>`;
    case "rule":
      return "<hr>";
    case "judgment":
      return `<div class="judgment"><p><strong>${escapeHtml(node.lead)}</strong> ${inlines(node.inlines)}</p>
<p>Confiança: ${escapeHtml(node.confidence)}. Base: ${inlines(node.basis)}.</p></div>`;
    case "image": {
      const data = images.get(node.sha256);
      if (!data) throw new Error("A imagem de um grafo não está no cofre");
      return `<figure><img alt="${escapeHtml(node.alt)}" src="data:image/png;base64,${escapeHtml(data)}">
<figcaption>${escapeHtml(node.caption)}</figcaption></figure>`;
    }
    case "table":
      return table(node);
  }
}

function blocks(nodes: IRBlock[], images: ReportImages): string {
  return nodes.map((n) => block(n, images)).join("\n");
}

function definitions(fields: { label: string; value: string }[]): string {
  return `<dl>${fields.map((f) => `<dt>${escapeHtml(f.label)}</dt><dd>${f.value}</dd>`).join("\n")}</dl>`;
}

export function toHtml(ir: ReportIR, images: ReportImages): string {
  const body: string[] = [];
  if (ir.draft) body.push(`<div class="draft">RASCUNHO</div>`);
  body.push(`<h1>${escapeHtml(ir.title)}</h1>`);
  body.push(definitions(coverFields(ir).map((f) => ({ label: f.label, value: escapeHtml(f.value) }))));
  for (const section of ir.sections) {
    const title = `${section.number ? `${section.number}. ` : ""}${escapeHtml(section.title)}`;
    const heading = section.key === "cover" ? "" : `<h2>${title}</h2>\n`;
    body.push(`<section>${heading}${blocks(section.blocks, images)}</section>`);
  }
  body.push(`<h2>Apêndice: fontes</h2>`);
  if (ir.sources.length === 0) body.push("<p>Nenhuma fonte citada.</p>");
  for (const source of ir.sources) {
    const fields = source.fields.map((f) => ({ label: f.label, value: inlines(f.value) }));
    body.push(`<h3 id="source-${source.n}">[E-${source.n}] ${escapeHtml(source.title)}</h3>\n${definitions(fields)}`);
  }
  if (ir.attributions.length > 0) body.push("<h2>Atribuições</h2>");
  for (const a of ir.attributions) {
    body.push(`<h3>${escapeHtml(a.title)}</h3>\n<p>${a.lines.map(escapeHtml).join("<br>\n")}</p>`);
  }
  if (ir.sources.length > 0) {
    const notes = ir.sources.map((s) => `<li id="note-${s.n}" value="${s.n}">${escapeHtml(s.footnote)}</li>`);
    body.push(`<h2>Notas</h2>\n<ol class="notes">${notes.join("\n")}</ol>`);
  }
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(ir.draft ? `RASCUNHO: ${ir.title}` : ir.title)}</title>
<style>${CSS}</style>
</head>
<body>
${body.join("\n")}
</body>
</html>
`;
}
