/** Small pieces several parts of a profile share. */
import type { ReactNode } from "react";

export const textLink =
  "rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]";

export function DataRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2 py-1 text-sm">
      <dt className="truncate text-muted-foreground" title={label}>
        {label}
      </dt>
      <dd className="selectable min-w-0 break-words">{children}</dd>
    </div>
  );
}
