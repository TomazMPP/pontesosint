/** Class names shared by the entity and evidence pickers. */
export const pickerTrigger = [
  "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md bg-sunken/60 pr-1.5 pl-2.5 text-sm shadow-[inset_0_0_0_1px_var(--input)] select-none",
  "hover:bg-accent data-popup-open:bg-accent focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)] disabled:opacity-50",
  "aria-invalid:shadow-[inset_0_0_0_1px_var(--destructive)]",
].join(" ");

export const pickerInput =
  "h-9 w-full min-w-0 border-b border-border bg-transparent pr-8 pl-2.5 text-sm outline-none placeholder:text-faint-foreground";

export const pickerList = "max-h-64 overflow-y-auto p-1";

export const pickerItem =
  "flex min-h-8 cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm outline-none select-none data-[selected=true]:bg-accent";

export const removeButton =
  "inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]";
