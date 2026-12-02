/** The stored document and the editor's JSON. Indexes are the same in both, so paths are too. */
import type { JSONContent } from "@tiptap/core";
import {
  parseReportDoc,
  REQUIRED_SECTIONS,
  SECTION_KEYS,
  type BlockNode,
  type ReportDoc,
  type SuggestionNode,
} from "@/domain/report/doc";
import { newId } from "@/repo/core";
import { ID_NODES } from "./nodes";

const WITH_ID = new Set(ID_NODES);
const MAX_START = 1_000_000;

/** Ids are filled here and not by the editor, so opening a report is not a change. */
function open(node: JSONContent): JSONContent {
  const { attrs, content, ...rest } = node;
  const id = WITH_ID.has(node.type ?? "") && !attrs?.id ? { id: newId() } : {};
  const children = node.type === "codeBlock" ? content?.map(({ marks: _, ...text }) => text) : content?.map(open);
  return { ...rest, ...((attrs || "id" in id) && { attrs: { ...attrs, ...id } }), ...(children && { content: children }) };
}

export function toEditorBlock(node: BlockNode | SuggestionNode): JSONContent {
  return open(node as JSONContent);
}

/** Adds a missing required section and gives an empty one a line to write on. */
export function toEditor(doc: ReportDoc): JSONContent {
  const stored = new Map(doc.content.content.map((s) => [s.attrs.key, s]));
  const required: ReadonlySet<string> = new Set(REQUIRED_SECTIONS);
  const sections = SECTION_KEYS.filter((key) => stored.has(key) || required.has(key)).map((key): JSONContent => {
    const section = stored.get(key);
    const content: JSONContent[] = section?.content.length ? (section.content as JSONContent[]) : [{ type: "paragraph" }];
    return open({ type: "section", attrs: { ...section?.attrs, key }, content });
  });
  return { type: "doc", content: sections };
}

function closeAttrs(node: JSONContent) {
  const attrs = Object.entries(node.attrs ?? {}).filter(([key, value]) => {
    if (key === "start") return Number.isInteger(value) && value > 1 && value <= MAX_START;
    return value !== null || key === "evidenceSha256";
  });
  return Object.fromEntries(attrs);
}

function close(node: JSONContent): JSONContent {
  return {
    ...node,
    ...(node.attrs && { attrs: closeAttrs(node) }),
    ...(node.content && { content: node.content.map(close) }),
  };
}

function isBlank(content: JSONContent[]): boolean {
  return content.length === 1 && content[0].type === "paragraph" && !content[0].content?.length;
}

/** Throws when the result is not a report document. */
export function fromEditor(json: JSONContent, meta: ReportDoc["meta"]): ReportDoc {
  const sections = (json.content ?? []).map(close).map((section) => {
    const content = section.content ?? [];
    return { ...section, content: isBlank(content) ? [] : content };
  });
  return parseReportDoc({ schemaVersion: 1, meta, content: { type: "doc", content: sections } });
}
