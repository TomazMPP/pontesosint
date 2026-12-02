import type { Node as PMNode } from "@tiptap/pm/model";
import type { SectionKey } from "@/domain/report/doc";
import { sectionTitle } from "./nodes";

export interface OutlineItem {
  pos: number;
  /** 0 is a section; headings inside it go from 1 to 6. */
  level: number;
  title: string;
}

/** Sections and the headings written in them, in reading order. */
export function outline(doc: PMNode): OutlineItem[] {
  const items: OutlineItem[] = [];
  doc.forEach((section, offset) => {
    items.push({ pos: offset, level: 0, title: sectionTitle(section.attrs.key as SectionKey) });
    section.descendants((node, at) => {
      if (node.type.name !== "heading" || !node.textContent.trim()) return;
      items.push({ pos: offset + 1 + at, level: node.attrs.level as number, title: node.textContent });
    });
  });
  return items;
}
