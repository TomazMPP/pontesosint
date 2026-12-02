/** Inserting and moving the blocks of a section. */
import type { Node as PMNode, NodeType } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

interface Place {
  pos: number;
  node: PMNode;
  index: number;
  section: PMNode;
}

/** The block of the section the selection starts in. */
function currentBlock(state: EditorState): Place | null {
  const { $from } = state.selection;
  if ($from.depth === 0) return null;
  const index = $from.index(1);
  const section = $from.node(1);
  if (index >= section.childCount) return null;
  return { pos: $from.posAtIndex(index, 1), node: section.child(index), index, section };
}

/** Puts a block after the current one, or in place of an empty paragraph. */
export function insertBlock(state: EditorState, node: PMNode): Transaction | null {
  const place = currentBlock(state);
  if (!place) return null;
  const end = place.pos + place.node.nodeSize;
  const blank = place.node.type.name === "paragraph" && place.node.content.size === 0;
  const at = blank ? place.pos : end;
  const tr = state.tr.replaceWith(at, end, node);
  const selection = node.isAtom ? NodeSelection.create(tr.doc, at) : Selection.near(tr.doc.resolve(at + 1));
  return tr.setSelection(selection).scrollIntoView();
}

/** Whether the text after the selection takes a node of this type. */
export function takesInline(state: EditorState, type: NodeType): boolean {
  const { $to } = state.selection;
  return $to.parent.canReplaceWith($to.index(), $to.index(), type);
}

/** Puts a node of the text after the selection. `null` where the text does not take it. */
export function insertInline(state: EditorState, node: PMNode): Transaction | null {
  if (!takesInline(state, node.type)) return null;
  const { $to } = state.selection;
  const tr = state.tr.insert($to.pos, node);
  return tr.setSelection(Selection.near(tr.doc.resolve($to.pos + node.nodeSize))).scrollIntoView();
}

/** Swaps the current block with its neighbour. `null` at the edge of the section. */
export function moveBlock(state: EditorState, direction: -1 | 1): Transaction | null {
  const place = currentBlock(state);
  if (!place) return null;
  const { pos, node, index, section } = place;
  const target = index + direction;
  if (target < 0 || target >= section.childCount) return null;
  const size = section.child(target).nodeSize;
  const to = direction < 0 ? pos - size : pos + size;
  const tr = state.tr.delete(pos, pos + node.nodeSize).insert(to, node);
  const { selection } = state;
  const inside = (at: number) => to + Math.max(1, Math.min(at - pos, node.nodeSize - 1));
  const moved =
    selection instanceof NodeSelection && selection.from === pos
      ? NodeSelection.create(tr.doc, to)
      : TextSelection.between(tr.doc.resolve(inside(selection.anchor)), tr.doc.resolve(inside(selection.head)));
  return tr.setSelection(moved).scrollIntoView();
}
