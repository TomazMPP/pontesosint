/** A popover at a point of the screen, for what was drawn or clicked there. */
import { useMemo, type ReactNode } from "react";
import { Popover as P } from "@base-ui/react/popover";
import type { XYPosition } from "@xyflow/react";
import { popupSurface } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { canvasRoot } from "./commands";

export function PointPopover({
  at,
  label,
  onClose,
  className,
  children,
}: {
  at: XYPosition;
  label: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const anchor = useMemo(() => ({ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }), [at.x, at.y]);
  return (
    <P.Root open onOpenChange={(open) => !open && onClose()}>
      <P.Portal>
        <P.Positioner anchor={anchor} side="bottom" sideOffset={8} collisionPadding={8} className="z-50 outline-none">
          <P.Popup
            aria-label={label}
            finalFocus={canvasRoot}
            className={cn(popupSurface, "max-w-[calc(100vw-1rem)] p-3", className)}
          >
            {children}
          </P.Popup>
        </P.Positioner>
      </P.Portal>
    </P.Root>
  );
}
