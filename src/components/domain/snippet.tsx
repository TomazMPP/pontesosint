import { snippetParts } from "@/repo/search";
import { cn } from "@/lib/utils";

/** Renders an FTS snippet; highlights come from control-char markers, never HTML. */
export function Snippet({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn("text-muted-foreground", className)}>
      {snippetParts(text).map((p, i) =>
        p.hl ? (
          <mark key={i} className="rounded-[2px] bg-foreground/12 px-px text-foreground">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}
