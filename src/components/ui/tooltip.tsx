import type { ReactElement, ReactNode } from "react";
import { Tooltip as T } from "@base-ui/react/tooltip";
import { cn } from "@/lib/utils";

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider delay={500} closeDelay={0}>
      {children}
    </T.Provider>
  );
}

/**
 * Tooltip around a single interactive element. The child is rendered as the
 * trigger (Base UI `render` prop), so it must accept a ref and props.
 */
export function Tip({
  content,
  shortcut,
  side = "bottom",
  children,
  className,
}: {
  content: ReactNode;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement<Record<string, unknown>>;
  className?: string;
}) {
  return (
    <T.Root>
      <T.Trigger render={children} />
      <T.Portal>
        <T.Positioner side={side} sideOffset={6} className="z-[60]">
          <T.Popup
            className={cn(
              "flex items-center gap-2 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-e2",
              "origin-(--transform-origin) transition-[opacity,scale] duration-(--dur-1) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0",
              className,
            )}
          >
            {content}
            {shortcut && <span className="font-mono text-2xs opacity-60">{shortcut}</span>}
          </T.Popup>
        </T.Positioner>
      </T.Portal>
    </T.Root>
  );
}
