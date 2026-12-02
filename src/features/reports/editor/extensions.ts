/** Every extension of the report editor. What is not here cannot be in a report. */
import { Extension, type AnyExtension, type Node } from "@tiptap/core";
import { UniqueID } from "@tiptap/extension-unique-id";
import { Plugin } from "@tiptap/pm/state";
import { ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import type { ComponentType } from "react";
import { newId } from "@/repo/core";
import { moveBlock } from "./blocks";
import { SectionGuard } from "./guard";
import { IssueMarks } from "./issues";
import { ID_NODES, OWN_NODES, ReportDocument, Section, type OwnNodeName } from "./nodes";
import { cleanSlice, isLink } from "./paste";

export type NodeViews = Partial<Record<OwnNodeName, ComponentType<ReactNodeViewProps>>>;

const Text = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension: AnyExtension) => {
      // As in `doc.ts`: an item holds any block.
      if (extension.name === "listItem") return (extension as Node).extend({ content: "block+" });
      if (extension.name !== "link") return extension;
      return extension.extend({
        // `data-host` shows the real address next to the text of the link.
        renderHTML: ({ HTMLAttributes: { href } }: { HTMLAttributes: { href: string } }) => [
          "a",
          isLink(href) ? { href, "data-host": new URL(href).host, rel: "noopener noreferrer nofollow" } : {},
          0,
        ],
      });
    });
  },
}).configure({
  document: false,
  trailingNode: false,
  link: { openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: isLink },
});

const Paste = Extension.create({
  name: "reportPaste",
  addProseMirrorPlugins: () => [new Plugin({ props: { transformPasted: cleanSlice } })],
});

const MoveKeys = Extension.create({
  name: "moveKeys",
  addKeyboardShortcuts() {
    const move = (direction: -1 | 1) => () => {
      const tr = moveBlock(this.editor.state, direction);
      if (tr) this.editor.view.dispatch(tr);
      return tr !== null;
    };
    return { "Alt-ArrowUp": move(-1), "Alt-ArrowDown": move(1) };
  },
});

/** `views` are the React components of the nodes; without them the schema is the same. */
export function reportExtensions(views: NodeViews = {}): AnyExtension[] {
  const own = OWN_NODES.map((node) => {
    const view = views[node.name as OwnNodeName];
    return view ? node.extend({ addNodeView: () => ReactNodeViewRenderer(view) }) : node;
  });
  return [
    ReportDocument,
    Text,
    Section,
    ...own,
    SectionGuard,
    IssueMarks,
    Paste,
    MoveKeys,
    UniqueID.configure({ types: ID_NODES, attributeName: "id", generateID: () => newId() }),
  ];
}
