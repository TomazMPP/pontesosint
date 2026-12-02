import type { OutlineItem } from "../editor/outline";
import { cn } from "@/lib/utils";

const INDENT = ["pl-2", "pl-5", "pl-8", "pl-11"];

interface Props {
  items: OutlineItem[];
  onGo: (pos: number) => void;
}

export function OutlinePanel({ items, onGo }: Props) {
  return (
    <nav aria-label="Seções do relatório" className="flex flex-col p-2">
      {items.map(({ pos, level, title }) => (
        <button
          key={pos}
          type="button"
          onClick={() => onGo(pos)}
          className={cn(
            "min-h-7 rounded-sm py-1 pr-2 text-left text-xs outline-none hover:bg-accent focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
            INDENT[Math.min(level, 3)],
            level === 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {title}
        </button>
      ))}
    </nav>
  );
}
