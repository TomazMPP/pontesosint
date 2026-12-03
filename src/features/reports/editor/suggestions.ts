/** Deciding on what the agent proposed. Accepting drops the envelope, rejecting drops the text. */
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { BlockNode } from "@/domain/report/doc";
import { saysNothing } from "@/domain/report/insert";
import type { AddedBlock } from "@/repo/reports";
import { toEditorBlock } from "./mapping";

function suggestionAt(state: EditorState, pos: number) {
  const node = state.doc.nodeAt(pos);
  return node?.type.name === "suggestion" ? node : null;
}

/** `null` when there is no suggestion at `pos`. */
export function acceptSuggestion(state: EditorState, pos: number): Transaction | null {
  const node = suggestionAt(state, pos);
  return node && state.tr.replaceWith(pos, pos + node.nodeSize, node.content);
}

/** `null` when there is no suggestion at `pos`. */
export function rejectSuggestion(state: EditorState, pos: number): Transaction | null {
  const node = suggestionAt(state, pos);
  if (!node) return null;
  const alone = state.doc.resolve(pos).parent.childCount === 1;
  const end = pos + node.nodeSize;
  return alone ? state.tr.replaceWith(pos, end, state.schema.nodes.paragraph.create()) : state.tr.delete(pos, end);
}

/**
 * Suggestions and canvas pictures written while the report was open go to
 * the end of their sections. A picture takes the place of a section that
 * says nothing, as it did in the stored report.
 */
export function appendBlocks(state: EditorState, added: AddedBlock[]): Transaction {
  const tr = state.tr.setMeta("addToHistory", false);
  for (const { section, node } of added) {
    const { doc } = tr;
    doc.forEach((child, offset) => {
      if (child.attrs.key !== section) return;
      const block = state.schema.nodeFromJSON(toEditorBlock(node));
      const end = offset + child.nodeSize - 1;
      const content = (child.toJSON() as { content?: BlockNode[] }).content ?? [];
      if (node.type === "graphImage" && saysNothing(content)) tr.replaceWith(offset + 1, end, block);
      else tr.insert(end, block);
    });
  }
  return tr;
}
