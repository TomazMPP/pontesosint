/** What may enter from the clipboard. HTML that the schema does not know is already gone here. */
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { webUrl } from "@/domain/report/doc";

/** As stored by `doc.ts`. */
const MAX_HREF = 2048;

/** Only full http(s) addresses are links; any other stays as text. */
export function isLink(href: unknown): href is string {
  return typeof href === "string" && href.length <= MAX_HREF && webUrl(href) !== null;
}

/** Pasted text is the person's text: it brings no section and no suggestion with it. */
const WRAPPERS = new Set(["section", "suggestion"]);

function cleanNode(node: PMNode): PMNode[] {
  const marks = node.marks.filter((mark) => mark.type.name !== "link" || isLink(mark.attrs.href));
  if (node.isText) return [node.mark(marks)];
  const content = cleanNodes(node.content);
  if (WRAPPERS.has(node.type.name)) return content;
  const attrs = "id" in node.attrs ? { ...node.attrs, id: null } : node.attrs;
  return [node.type.create(attrs, content, marks)];
}

function cleanNodes(fragment: Fragment): PMNode[] {
  return fragment.content.flatMap(cleanNode);
}

/** Open levels that remain on one side once the wrappers are gone. */
function openDepth(slice: Slice, side: "firstChild" | "lastChild", depth: number): number {
  let kept = 0;
  let node = slice.content[side];
  for (let left = depth; left > 0 && node; left--) {
    if (!WRAPPERS.has(node.type.name)) kept++;
    node = node[side];
  }
  return kept;
}

export function cleanSlice(slice: Slice): Slice {
  return new Slice(
    Fragment.fromArray(cleanNodes(slice.content)),
    openDepth(slice, "firstChild", slice.openStart),
    openDepth(slice, "lastChild", slice.openEnd),
  );
}
