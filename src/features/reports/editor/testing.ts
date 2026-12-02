/** Test-only: the editor's schema and states without a browser. */
import { getSchema } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, Selection } from "@tiptap/pm/state";
import type { BlockNode, SectionKey, SuggestionNode } from "@/domain/report/doc";
import { docWith } from "@/repo/report-testing";
import { reportExtensions } from "./extensions";
import { toEditor } from "./mapping";

export const schema = getSchema(reportExtensions());

export function reportDoc(sections: Partial<Record<SectionKey, (BlockNode | SuggestionNode)[]>>) {
  return docWith("investigation", sections);
}

export function editorState(sections: Partial<Record<SectionKey, (BlockNode | SuggestionNode)[]>>): EditorState {
  const doc = schema.nodeFromJSON(toEditor(reportDoc(sections)));
  doc.check();
  return EditorState.create({ doc, schema });
}

export function suggests(...content: BlockNode[]): SuggestionNode {
  return { type: "suggestion", attrs: { runId: "run1", createdAt: "2026-12-01T10:00:00.000Z", tainted: true }, content };
}

/** Position of the first node `test` accepts. */
export function find(doc: PMNode, test: (node: PMNode) => boolean): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found === -1 && test(node)) found = pos;
    return found === -1;
  });
  if (found === -1) throw new Error("not found");
  return found;
}

export function findText(doc: PMNode, text: string): number {
  return find(doc, (node) => node.isTextblock && node.textContent === text);
}

export function cursorIn(state: EditorState, text: string): EditorState {
  const pos = findText(state.doc, text);
  return state.apply(state.tr.setSelection(Selection.near(state.doc.resolve(pos + 1))));
}

/** The blocks of a section as `type:text`. */
export function shape(doc: PMNode, key: SectionKey): string[] {
  const section = doc.children.find((child) => child.attrs.key === key);
  return section?.children.map((node) => `${node.type.name}:${node.textContent}`) ?? [];
}

