/**
 * The little markup a model answer may use, read into data. Nothing here makes
 * HTML: what is not recognized stays as the text it is.
 */
export type Inline =
  | { type: "text" | "strong" | "code"; text: string }
  /** `text` is the address itself, so a label cannot pose as another site. */
  | { type: "link"; href: string; text: string };

export type TextBlock =
  | { type: "paragraph" | "heading"; content: Inline[] }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "code"; text: string };

const FENCE = /^\s*```/;
const HEADING = /^#{1,6}\s+(.*)$/;
const ITEM = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.*)$/;

export function parseText(source: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  const endParagraph = () => {
    if (paragraph.length > 0) blocks.push({ type: "paragraph", content: parseInline(paragraph.join("\n")) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      endParagraph();
      const code: string[] = [];
      // An answer still being written may not have closed it yet.
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i]);
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (heading) {
      endParagraph();
      blocks.push({ type: "heading", content: parseInline(heading[1]) });
    } else if (item) {
      endParagraph();
      addItem(blocks, item[1], item[2]);
    } else if (line.trim() === "") {
      endParagraph();
    } else {
      paragraph.push(line);
    }
  }
  endParagraph();
  return blocks;
}

function addItem(blocks: TextBlock[], number: string | undefined, text: string): void {
  const last = blocks.at(-1);
  const ordered = number !== undefined;
  if (last?.type === "list" && last.ordered === ordered) last.items.push(parseInline(text));
  else blocks.push({ type: "list", ordered, start: Number(number ?? 1), items: [parseInline(text)] });
}

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|https?:\/\/[^\s<>"'`´“”]+/gi;

function parseInline(text: string): Inline[] {
  const parts: Inline[] = [];
  let at = 0;
  const addText = (end: number) => {
    if (end > at) parts.push({ type: "text", text: text.slice(at, end) });
  };
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, strong] = match;
    const token = code ? { type: "code" as const, text: code } : strong ? { type: "strong" as const, text: strong } : null;
    // The punctuation that closes a sentence or a markdown link is not part of the address.
    const address = token ? whole : whole.replace(/[.,;:!?)\]}*_]+$/, "");
    const url = token ? null : webUrl(address);
    if (!token && !url) continue;
    addText(match.index);
    parts.push(token ?? { type: "link", href: url!, text: shownUrl(url!) });
    at = match.index + address.length;
  }
  addText(text.length);
  return parts;
}

/** An http(s) address without user and password, which can pose as a domain. Null for anything else. */
export function webUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The whole domain first, in the form the network uses (punycode). */
function shownUrl(href: string): string {
  return href.replace(/^https?:\/\//, "").replace(/\/$/, "");
}
