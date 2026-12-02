/** Deciding on what the agent proposed. Accepting drops the envelope, rejecting drops the text. */
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { AddedSuggestion } from "@/repo/reports";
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

/** Suggestions written while the report was open go to the end of their sections. */
export function appendSuggestions(state: EditorState, added: AddedSuggestion[]): Transaction {
  const tr = state.tr.setMeta("addToHistory", false);
  for (const { section, node } of added) {
    const { doc } = tr;
    doc.forEach((child, offset) => {
      if (child.attrs.key !== section) return;
      tr.insert(offset + child.nodeSize - 1, state.schema.nodeFromJSON(toEditorBlock(node)));
    });
  }
  return tr;
}
