/** Sections are fixed: no edit removes, repeats or reorders one (docs/relatorios.md, section 2). */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";

function keys(doc: PMNode): string {
  return doc.children.map((section) => section.attrs.key as string).join();
}

export function keepsSections(before: PMNode, after: PMNode): boolean {
  return keys(before) === keys(after);
}

export const SectionGuard = Extension.create({
  name: "sectionGuard",
  addProseMirrorPlugins: () => [
    new Plugin({ filterTransaction: (tr, state) => !tr.docChanged || keepsSections(state.doc, tr.doc) }),
  ],
});
