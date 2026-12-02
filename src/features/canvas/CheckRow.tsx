/** A checkbox with its label, as one row to click. */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function CheckRow({
  checked,
  onChange,
  className,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex min-h-7 cursor-pointer items-center gap-2 rounded-sm px-1.5 text-sm hover:bg-accent", className)}>
      <input
        type="checkbox"
        className="size-3.5 shrink-0 accent-foreground"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}
