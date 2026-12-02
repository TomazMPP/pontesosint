/** The validator's findings, drawn on the text they are about. */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { ReportIssue } from "@/repo/report-validate";

const key = new PluginKey<DecorationSet>("reportIssues");

/** Position of the node at `path` (child indexes), or `null` when there is none. */
export function positionOf(doc: PMNode, path: readonly number[]): number | null {
  if (path.length === 0) return null;
  let parent = doc;
  let start = 0;
  for (const [depth, index] of path.entries()) {
    if (index >= parent.childCount) return null;
    let pos = start;
    for (let i = 0; i < index; i++) pos += parent.child(i).nodeSize;
    if (depth === path.length - 1) return pos;
    parent = parent.child(index);
    start = pos + 1;
  }
  return null;
}

function decorations(doc: PMNode, issues: readonly ReportIssue[]): DecorationSet {
  const marks = issues.flatMap((issue, index) => {
    const pos = positionOf(doc, issue.path);
    const node = pos === null ? null : doc.nodeAt(pos);
    // A finding about a whole section is only listed.
    if (pos === null || !node || issue.path.length < 2) return [];
    return [Decoration.node(pos, pos + node.nodeSize, { class: `issue-${issue.level}` }, { issue: index })];
  });
  return DecorationSet.create(doc, marks);
}

/** `issues` must be about the document in `state`. */
export function showIssues(state: EditorState, issues: readonly ReportIssue[]): Transaction {
  return state.tr.setMeta(key, decorations(state.doc, issues)).setMeta("addToHistory", false);
}

/** Where a finding is now, after the edits made since. */
export function issuePosition(state: EditorState, issue: ReportIssue, index: number): number | null {
  const [found] = key.getState(state)?.find(undefined, undefined, (spec) => spec.issue === index) ?? [];
  return found ? found.from : positionOf(state.doc, issue.path.slice(0, 1));
}

export const IssueMarks = Extension.create({
  name: "issueMarks",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, old) => (tr.getMeta(key) as DecorationSet | undefined) ?? old.map(tr.mapping, tr.doc),
      },
      props: { decorations: (state) => key.getState(state) },
    }),
  ],
});
