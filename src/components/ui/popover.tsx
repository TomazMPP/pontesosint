import type { ComponentProps } from "react";
import { Popover as P } from "@base-ui/react/popover";
import { cn } from "@/lib/utils";
import { popupSurface } from "./overlay";

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;

export function PopoverContent({
  className,
  side = "bottom",
  align = "start",
  sideOffset = 6,
  children,
  ...props
}: ComponentProps<typeof P.Popup> & {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
}) {
  return (
    <P.Portal>
      <P.Positioner side={side} align={align} sideOffset={sideOffset} className="z-50 outline-none">
        <P.Popup className={cn(popupSurface, "p-3", className)} {...props}>
          {children}
        </P.Popup>
      </P.Positioner>
    </P.Portal>
  );
}
