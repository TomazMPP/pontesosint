import type { ComponentProps, ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { ContextMenu as CM } from "@base-ui/react/context-menu";
import { cn } from "@/lib/utils";
import { menuItem, popupSurface } from "./overlay";

// ------------------------------------------------------------- dropdown menu

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;

export function DropdownMenuContent({
  className,
  side = "bottom",
  align = "start",
  sideOffset = 4,
  children,
  ...props
}: ComponentProps<typeof Menu.Popup> & {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
}) {
  return (
    <Menu.Portal>
      <Menu.Positioner side={side} align={align} sideOffset={sideOffset} className="z-50 outline-none">
        <Menu.Popup className={cn(popupSurface, "min-w-44 p-1", className)} {...props}>
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export function DropdownMenuItem({
  className,
  shortcut,
  destructive,
  children,
  ...props
}: ComponentProps<typeof Menu.Item> & { shortcut?: string; destructive?: boolean; children?: ReactNode }) {
  return (
    <Menu.Item className={cn(menuItem, destructive && "text-destructive [&_svg]:text-destructive", className)} {...props}>
      {children}
      {shortcut && <span className="ml-auto pl-4 font-mono text-2xs text-faint-foreground">{shortcut}</span>}
    </Menu.Item>
  );
}

export function DropdownMenuSeparator({ className }: { className?: string }) {
  return <Menu.Separator className={cn("my-1 h-px bg-border", className)} />;
}

export function DropdownMenuLabel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("px-2 pt-1.5 pb-1 text-2xs font-medium text-faint-foreground uppercase", className)}>{children}</div>;
}

// ------------------------------------------------------------- context menu

export const ContextMenu = CM.Root;
export const ContextMenuTrigger = CM.Trigger;

export function ContextMenuContent({ className, children, ...props }: ComponentProps<typeof CM.Popup>) {
  return (
    <CM.Portal>
      <CM.Positioner className="z-50 outline-none">
        <CM.Popup className={cn(popupSurface, "min-w-48 p-1", className)} {...props}>
          {children}
        </CM.Popup>
      </CM.Positioner>
    </CM.Portal>
  );
}

export function ContextMenuItem({
  className,
  shortcut,
  destructive,
  children,
  ...props
}: ComponentProps<typeof CM.Item> & { shortcut?: string; destructive?: boolean; children?: ReactNode }) {
  return (
    <CM.Item className={cn(menuItem, destructive && "text-destructive [&_svg]:text-destructive", className)} {...props}>
      {children}
      {shortcut && <span className="ml-auto pl-4 font-mono text-2xs text-faint-foreground">{shortcut}</span>}
    </CM.Item>
  );
}

export function ContextMenuSeparator({ className }: { className?: string }) {
  return <CM.Separator className={cn("my-1 h-px bg-border", className)} />;
}
