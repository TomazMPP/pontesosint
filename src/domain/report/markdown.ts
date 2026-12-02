/** GitHub Flavored Markdown, with footnotes. Everything from the database is literal text. */
import { STATUS_LABEL, type Status } from "@/domain/model";
import { webUrl } from "./doc";
import { coverFields, type IRBlock, type IRInline, type IRTable, type ReportIR } from "./ir";

/** The status shapes of the interface, as characters. */
const STATUS_CHAR: Record<Status, string> = { fact: "■", claim: "□", inference: "⬚", hypothesis: "▨" };

/**
 * Text as literal Markdown on one line: no formatting, no HTML, no entity and
 * no automatic web link.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[\\`*_{}[\]()~|^$!#+]/g, "\\$&")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/:(?=\/\/)/g, "&#58;")
    .replace(/\b(www)\./gi, "$1&#46;")
    .replace(/^(\s*)([-=])/, "$1\\$2")
    .replace(/^(\s*\d+)([.)])/, "$1\\$2");
}

function inline(node: IRInline): string {
  switch (node.type) {
    case "break":
      return "<br>";
    case "status":
      return `${STATUS_CHAR[node.status]} ${STATUS_LABEL[node.status]}`;
    case "ref": {
      const locator = node.locator ? ` (${escapeMarkdown(node.locator)})` : "";
      return `\\[E-${node.n}\\]${node.first ? `[^E-${node.n}]` : ""}${locator}`;
    }
    case "text": {
      let out = escapeMarkdown(node.text);
      for (const mark of node.marks) out = wrap(out, mark);
      // A pipe would end a table cell.
      const url = webUrl(node.href);
      return url ? `${out} (<${url.replaceAll("|", "%7C")}>)` : out;
    }
  }
}

/** Emphasis needs text next to the markers, so the spaces go outside. */
function wrap(text: string, mark: string): string {
  const sign = { bold: "**", italic: "*", strike: "~~" }[mark];
  if (!sign) return text;
  const [, before, body, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return body ? `${before}${sign}${body}${sign}${after}` : text;
}

function inlines(nodes: IRInline[]): string {
  // A list marker can be split between two pieces of text.
  return nodes.map(inline).join("").trim().replace(/^(\d+)([.)])/, "$1\\$2");
}

function table(t: IRTable): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    line(t.headers.map(escapeMarkdown)),
    line(t.headers.map(() => "---")),
    ...t.rows.map((row) => line(row.map(inlines))),
  ].join("\n");
}

function code(raw: string): string {
  // A lone CR also ends a line.
  const text = raw.replace(/\r\n?/g, "\n");
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

function indent(text: string, prefix: string): string {
  return text.replace(/\n/g, `\n${prefix}`);
}

function block(node: IRBlock): string {
  switch (node.type) {
    case "paragraph":
      return inlines(node.inlines);
    case "heading":
      // Levels 1 and 2 belong to the title and the sections.
      return `${"#".repeat(Math.min(6, node.level + 2))} ${inlines(node.inlines)}`;
    case "list":
      return node.items
        .map((item, i) => {
          const bullet = node.ordered ? `${node.start + i}. ` : "- ";
          return bullet + indent(blocks(item), " ".repeat(bullet.length));
        })
        .join("\n");
    case "quote":
      return `> ${indent(blocks(node.blocks), "> ")}`;
    case "code":
      return code(node.text);
    case "rule":
      return "---";
    case "judgment":
      return [
        `**${escapeMarkdown(node.lead)}** ${inlines(node.inlines)}`,
        `Confiança: ${escapeMarkdown(node.confidence)}. Base: ${inlines(node.basis)}.`,
      ].join("\n\n");
    case "image":
      return [`*${escapeMarkdown(node.caption || node.alt)}*`, `Imagem (PNG), SHA-256: ${node.sha256}`].join("\n\n");
    case "table":
      return table(node);
  }
}

function blocks(nodes: IRBlock[]): string {
  return nodes.map(block).join("\n\n");
}

export function toMarkdown(ir: ReportIR): string {
  const parts: string[] = [];
  if (ir.draft) parts.push("**RASCUNHO**");
  parts.push(`# ${escapeMarkdown(ir.title)}`);
  parts.push(
    coverFields(ir)
      .map((f) => `- ${f.label}: ${escapeMarkdown(f.value)}`)
      .join("\n"),
  );
  for (const section of ir.sections) {
    if (section.key !== "cover") parts.push(`## ${section.number ? `${section.number}. ` : ""}${section.title}`);
    if (section.blocks.length > 0) parts.push(blocks(section.blocks));
  }
  parts.push("## Apêndice: fontes");
  if (ir.sources.length === 0) parts.push("Nenhuma fonte citada.");
  for (const source of ir.sources) {
    parts.push(
      [
        `### \\[E-${source.n}\\] ${escapeMarkdown(source.title)}`,
        "",
        ...source.fields.map((f) => `- ${f.label}: ${inlines(f.value)}`),
      ].join("\n"),
    );
  }
  if (ir.attributions.length > 0) parts.push("## Atribuições");
  for (const attribution of ir.attributions) {
    parts.push(`### ${attribution.title}`, attribution.lines.map(escapeMarkdown).join("<br>\n"));
  }
  const notes = ir.sources.map((s) => `[^E-${s.n}]: ${escapeMarkdown(s.footnote)}`);
  if (notes.length > 0) parts.push(notes.join("\n"));
  return `${parts.join("\n\n")}\n`;
}
