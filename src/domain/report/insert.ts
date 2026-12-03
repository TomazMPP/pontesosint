/** Adding a block to a report from outside its editor, as a picture of a canvas is. */
import {
  inlineText,
  NOTHING_TO_REPORT,
  SECTION_KEYS,
  type BlockNode,
  type ReportDoc,
  type SectionKey,
  type SectionNode,
  type SuggestionNode,
} from "./doc";

/**
 * A section that says nothing yet: no block, or one paragraph that is empty
 * or says "Nada a relatar.". A citation is something said: `inlineText` has
 * no text for it, and the paragraph would be lost with it.
 */
export function saysNothing(content: readonly (BlockNode | SuggestionNode)[]): boolean {
  if (content.length === 0) return true;
  const [only] = content;
  if (content.length > 1 || only.type !== "paragraph") return false;
  if (only.content?.some((n) => n.type === "citation")) return false;
  const text = inlineText(only.content).trim();
  return text === "" || text === NOTHING_TO_REPORT;
}

/**
 * `doc` with `node` at the end of the section `key`. A section that said
 * nothing loses that paragraph, so the report does not say "Nada a relatar."
 * above what it now shows. A missing section is added in its place.
 */
export function appendBlock(doc: ReportDoc, key: SectionKey, node: BlockNode): ReportDoc {
  const sections = doc.content.content;
  const at = sections.findIndex((s) => s.attrs.key === key);
  let content: SectionNode[];
  if (at === -1) {
    const order = SECTION_KEYS.indexOf(key);
    const before = sections.filter((s) => SECTION_KEYS.indexOf(s.attrs.key) < order);
    const after = sections.filter((s) => SECTION_KEYS.indexOf(s.attrs.key) > order);
    content = [...before, { type: "section", attrs: { key }, content: [node] }, ...after];
  } else {
    content = sections.map((s, i) => {
      if (i !== at) return s;
      return { ...s, content: saysNothing(s.content) ? [node] : [...s.content, node] };
    });
  }
  return { ...doc, content: { ...doc.content, content } };
}
