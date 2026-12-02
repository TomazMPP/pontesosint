/** A model answer as React nodes. No HTML, no images; links open only on click. */
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { openLink } from "@/lib/open-link";
import { parseText, type Inline, type TextBlock } from "./rich-text";

export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseText(text), [text]);
  return (
    <div className={cn("selectable flex min-w-0 flex-col gap-2 text-sm leading-relaxed break-words", className)}>
      {blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </div>
  );
}

function Block({ block }: { block: TextBlock }) {
  switch (block.type) {
    case "code":
      return (
        <pre className="rounded-md bg-sunken px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap">{block.text}</pre>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          start={block.ordered ? block.start : undefined}
          className={cn("flex flex-col gap-1 pl-5", block.ordered ? "list-decimal" : "list-disc")}
        >
          {block.items.map((item, i) => (
            <li key={i} className="marker:text-faint-foreground">
              <Line content={item} />
            </li>
          ))}
        </List>
      );
    }
    default:
      return (
        <p className={cn("whitespace-pre-wrap", block.type === "heading" && "font-semibold")}>
          <Line content={block.content} />
        </p>
      );
  }
}

function Line({ content }: { content: Inline[] }) {
  return content.map((part, i) => {
    switch (part.type) {
      case "link":
        return (
          <button
            key={i}
            type="button"
            title={part.href}
            onClick={() => void openLink(part.href)}
            className="inline text-left break-all underline decoration-faint-foreground underline-offset-2 hover:decoration-foreground"
          >
            {part.text}
          </button>
        );
      case "code":
        return (
          <code key={i} className="rounded-sm bg-sunken px-1 font-mono text-xs break-all">
            {part.text}
          </code>
        );
      case "strong":
        return (
          <strong key={i} className="font-semibold">
            {part.text}
          </strong>
        );
      default:
        return part.text;
    }
  });
}
