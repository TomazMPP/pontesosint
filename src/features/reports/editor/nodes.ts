/** The report's own Tiptap nodes. They hold references; what they show is read from the database. */
import { Node, type NodeConfig } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { parseNode, REQUIRED_SECTIONS, SECTION_LABEL, type SectionKey } from "@/domain/report/doc";

/** Attributes travel in `data-attrs`; nothing else of a pasted element becomes one. */
const attribute = (config: { default: unknown } | { isRequired: true }) => ({
  ...config,
  rendered: false,
  parseHTML: () => null,
});
const required = attribute({ isRequired: true });
const optional = attribute({ default: null });

function readAttrs(name: string, el: HTMLElement) {
  try {
    const node = parseNode({ type: name, attrs: JSON.parse(el.getAttribute("data-attrs") ?? "") });
    return node && "attrs" in node && node.attrs ? { ...node.attrs } : false;
  } catch {
    return false;
  }
}

/** How a node goes to the clipboard and comes back. */
function clipboard(name: string, tag: "div" | "span", hasText = false): Partial<NodeConfig> {
  return {
    parseHTML: () => [{ tag: `${tag}[data-report="${name}"]`, getAttrs: (el) => readAttrs(name, el) }],
    renderHTML: ({ node }) => {
      const attrs = { "data-report": name, "data-attrs": JSON.stringify(node.attrs) };
      return hasText ? [tag, attrs, 0] : [tag, attrs];
    },
  };
}

function block(name: string, attrs: string[], config: Partial<NodeConfig> = {}) {
  return Node.create({
    name,
    group: "block",
    atom: true,
    draggable: true,
    addAttributes: () => Object.fromEntries(attrs.map((key) => [key, required])),
    ...clipboard(name, "div"),
    ...config,
  });
}

/** `section*`: a section has a required key, so the schema cannot create one by itself. */
export const ReportDocument = Node.create({ name: "doc", topNode: true, content: "section*" });

export function sectionTitle(key: SectionKey): string {
  const index = (REQUIRED_SECTIONS as readonly string[]).indexOf(key);
  return index === -1 ? SECTION_LABEL[key] : `${index + 1}. ${SECTION_LABEL[key]}`;
}

function sectionView(node: PMNode) {
  const title = sectionTitle(node.attrs.key as SectionKey);
  const dom = document.createElement("section");
  dom.setAttribute("aria-label", title);
  dom.dataset.section = String(node.attrs.key);
  const heading = document.createElement("h2");
  heading.contentEditable = "false";
  heading.textContent = title;
  const contentDOM = document.createElement("div");
  dom.append(heading, ...sectionHint(node.attrs.key as SectionKey), contentDOM);
  return { dom, contentDOM };
}

/** The cover looks empty while it is edited: the export writes most of it. */
function sectionHint(key: SectionKey): HTMLElement[] {
  if (key !== "cover") return [];
  const hint = document.createElement("p");
  hint.contentEditable = "false";
  hint.className = "report-section-hint";
  hint.textContent =
    "Título, versão, data, autoria e marcação entram na capa ao exportar. O que você escrever aqui aparece logo abaixo deles.";
  return [hint];
}

export const Section = Node.create({
  name: "section",
  content: "(block | suggestion)+",
  isolating: true,
  defining: true,
  selectable: false,
  addAttributes: () => ({ key: required }),
  renderHTML: ({ node }) => ["section", { "data-section": node.attrs.key }, 0],
  addNodeView: () => (props) => sectionView(props.node),
});

/** Without a parse rule: pasted text is never a suggestion. */
export const Suggestion = Node.create({
  name: "suggestion",
  content: "block+",
  isolating: true,
  defining: true,
  selectable: false,
  addAttributes: () => ({ runId: required, createdAt: required, tainted: required }),
  renderHTML: () => ["div", { "data-suggestion": "" }, 0],
});

export const Citation = Node.create({
  name: "citation",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({
    evidenceId: required,
    statement: optional,
    citationId: optional,
    locator: optional,
    evidenceSha256: optional,
  }),
  ...clipboard("citation", "span"),
});

export const EntityCard = block("entityCard", ["entityId", "fields"]);
export const Timeline = block("timeline", ["items"]);
export const GraphImage = block("graphImage", ["canvasId", "viewport", "assetSha256", "caption"]);
export const EvidenceTable = block("evidenceTable", ["evidenceIds", "columns"]);
export const KeyJudgment = block("keyJudgment", ["likelihood", "confidence", "basis"], {
  content: "inline*",
  atom: false,
  draggable: false,
  defining: true,
  ...clipboard("keyJudgment", "div", true),
});

export const OWN_NODES = [Citation, EntityCard, Timeline, GraphImage, EvidenceTable, KeyJudgment, Suggestion];
export type OwnNodeName =
  | "citation"
  | "entityCard"
  | "timeline"
  | "graphImage"
  | "evidenceTable"
  | "keyJudgment"
  | "suggestion";

/** Nodes that carry a stable `id`, as in `doc.ts`. */
export const ID_NODES = [
  "section",
  "suggestion",
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "codeBlock",
  "horizontalRule",
  "entityCard",
  "timeline",
  "graphImage",
  "evidenceTable",
  "keyJudgment",
];
