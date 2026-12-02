/** A side panel in a popover, for windows too narrow to show it. */
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface Props {
  label: string;
  /** Where the keyboard goes when it closes. */
  returnFocus?: () => HTMLElement;
  className: string;
  children: (close: () => void) => ReactNode;
}

export function PanelPopover({ label, returnFocus, className, children }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" className={className} />}>{label}</PopoverTrigger>
      <PopoverContent
        align="end"
        finalFocus={returnFocus}
        aria-label={label}
        className="max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
      >
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}
