import type { ComponentProps, ReactNode } from "react";
import { Dialog as D } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  className,
  children,
  size = "md",
  showClose = true,
  ...props
}: ComponentProps<typeof D.Popup> & { size?: "sm" | "md" | "lg" | "xl"; showClose?: boolean; children?: ReactNode }) {
  const width = { sm: "w-[380px]", md: "w-[480px]", lg: "w-[640px]", xl: "w-[860px]" }[size];
  return (
    <D.Portal>
      <D.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity duration-(--dur-2) data-starting-style:opacity-0 data-ending-style:opacity-0 dark:bg-black/60" />
      <D.Popup
        className={cn(
          "fixed top-[12vh] left-1/2 z-50 flex max-h-[76vh] max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col rounded-xl bg-popover text-foreground shadow-[var(--e3),var(--top)] outline-none",
          "transition-[opacity,scale] duration-(--dur-2) ease-out data-starting-style:scale-[0.98] data-starting-style:opacity-0 data-ending-style:scale-[0.98] data-ending-style:opacity-0",
          width,
          className,
        )}
        {...props}
      >
        {children}
        {showClose && (
          <D.Close
            aria-label="Fechar"
            className="absolute top-3 right-3 inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </D.Close>
        )}
      </D.Popup>
    </D.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-1 px-5 pt-4 pb-3 pr-10", className)} {...props} />;
}

export function DialogBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-2", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex items-center justify-end gap-2 px-5 pt-3 pb-4", className)} {...props} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof D.Title>) {
  return <D.Title className={cn("text-base font-semibold tracking-tight", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof D.Description>) {
  return <D.Description className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
