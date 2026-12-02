/** What the toolbar, the keyboard and the panels do to the open text. */
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Selection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { toast } from "@/components/ui/toast";
import { insertBlock, insertInline, takesInline } from "./blocks";
import type { DialogKind, ReportView } from "./context";
import { OWN_NODES, Suggestion } from "./nodes";

type OpenDialog = ReportView["openDialog"];

/** Puts the selection at a node and shows it. */
export function goTo(view: EditorView, pos: number) {
  const { doc, tr } = view.state;
  const node = doc.nodeAt(pos);
  if (!node) return;
  view.dispatch(tr.setSelection(node.isAtom ? NodeSelection.create(doc, pos) : Selection.near(doc.resolve(pos + 1))));
  view.focus();
  const dom = view.nodeDOM(pos);
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "start" });
}

/** Asks for the attributes of a new node and inserts it where the cursor is. */
export function insertNode(view: EditorView, kind: DialogKind, openDialog: OpenDialog) {
  const type = view.state.schema.nodes[kind];
  const inline = type.isInline;
  if (inline && !takesInline(view.state, type)) {
    toast.show("Coloque o cursor em um texto para citar");
    return;
  }
  openDialog({
    kind,
    attrs: null,
    apply: (attrs) => {
      const node = type.create(attrs);
      const tr = inline ? insertInline(view.state, node) : insertBlock(view.state, node);
      if (tr) view.dispatch(tr);
      else toast.show("Coloque o cursor em uma seção para inserir");
    },
  });
}

/** The node whose attributes a dialog edits: the selected one, or the judgment around the cursor. */
export function editableNode(state: EditorState): PMNode | null {
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    const { name } = selection.node.type;
    return OWN_NODES.some((own) => own !== Suggestion && own.name === name) ? selection.node : null;
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === "keyJudgment") return $from.node(depth);
  }
  return null;
}

/** Opens the dialog of that node. `false` when there is none. */
export function editNode(view: EditorView, openDialog: OpenDialog): boolean {
  const node = editableNode(view.state);
  if (!node) return false;
  openDialog({
    kind: node.type.name as DialogKind,
    attrs: node.attrs,
    apply: (attrs) => {
      // The text around it may have changed while the dialog was open.
      view.state.doc.descendants((found, pos) => {
        if (found === node) view.dispatch(view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, ...attrs }));
        return found !== node;
      });
    },
  });
  return true;
}

/** Puts an address on the selected text, or writes it when nothing is selected. Empty removes the link. */
export function setLink(editor: Editor, href: string) {
  const chain = editor.chain().focus().extendMarkRange("link");
  if (!href) chain.unsetLink().run();
  else if (editor.state.selection.empty && !editor.isActive("link")) {
    chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
  } else chain.setLink({ href }).run();
}
