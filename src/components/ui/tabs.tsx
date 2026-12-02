import type { ComponentProps } from "react";
import { Tabs as T } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

export const Tabs = T.Root;

/** Underline tabs: quiet, dense, with a sliding indicator. */
export function TabsList({ className, children, ...props }: ComponentProps<typeof T.List>) {
  return (
    <T.List className={cn("relative flex items-center gap-1 border-b border-border px-4", className)} {...props}>
      {children}
      <T.Indicator className="absolute bottom-[-1px] left-0 h-px w-(--active-tab-width) translate-x-(--active-tab-left) bg-foreground transition-[translate,width] duration-(--dur-3) ease-out" />
    </T.List>
  );
}

export function TabsTab({ className, ...props }: ComponentProps<typeof T.Tab>) {
  return (
    <T.Tab
      className={cn(
        "relative flex h-9 items-center gap-1.5 px-2 text-sm text-muted-foreground outline-none select-none",
        "hover:text-foreground data-active:text-foreground focus-visible:rounded-sm focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
        "[&_svg]:size-3.5",
        className,
      )}
      {...props}
    />
  );
}

export function TabsPanel({ className, ...props }: ComponentProps<typeof T.Panel>) {
  return <T.Panel className={cn("min-h-0 flex-1 outline-none", className)} {...props} />;
}

/** Segmented control (pill tabs) for compact view switches. */
export function SegmentedList({ className, ...props }: ComponentProps<typeof T.List>) {
  return <T.List className={cn("inline-flex items-center gap-0.5 rounded-md bg-sunken p-0.5", className)} {...props} />;
}

export function SegmentedTab({ className, ...props }: ComponentProps<typeof T.Tab>) {
  return (
    <T.Tab
      className={cn(
        "flex h-6 items-center gap-1.5 rounded-sm px-2 text-xs text-muted-foreground outline-none select-none",
        "hover:text-foreground data-active:bg-card data-active:text-foreground data-active:shadow-e1 [&_svg]:size-3.5",
        className,
      )}
      {...props}
    />
  );
}
