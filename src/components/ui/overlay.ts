/** Shared surface classes for floating UI (menus, popovers, selects). */
export const popupSurface = [
  "z-50 rounded-lg bg-popover text-foreground shadow-[var(--e3),var(--top)] outline-none",
  "origin-(--transform-origin) transition-[opacity,scale] duration-(--dur-1) ease-out",
  "data-starting-style:scale-[0.97] data-starting-style:opacity-0 data-ending-style:scale-[0.97] data-ending-style:opacity-0",
].join(" ");

export const menuItem = [
  "relative flex h-7 cursor-default items-center gap-2 rounded-sm px-2 text-sm text-foreground outline-none select-none",
  "data-highlighted:bg-accent data-disabled:opacity-45",
  "[&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
].join(" ");
