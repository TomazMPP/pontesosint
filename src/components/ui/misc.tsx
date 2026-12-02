import type { ComponentProps, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-sunken px-1 font-mono text-2xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
        className,
      )}
      {...props}
    />
  );
}

export function Badge({
  className,
  variant = "default",
  ...props
}: ComponentProps<"span"> & { variant?: "default" | "outline" | "solid" | "destructive" | "warning" }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-2xs font-medium whitespace-nowrap [&_svg]:size-3",
        variant === "default" && "bg-accent text-muted-foreground",
        variant === "outline" && "text-muted-foreground shadow-[inset_0_0_0_1px_var(--border-strong)]",
        variant === "solid" && "bg-foreground text-background",
        variant === "destructive" && "bg-destructive/12 text-destructive",
        variant === "warning" && "bg-warning/14 text-warning",
        className,
      )}
      {...props}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-3.5 animate-spinner text-muted-foreground", className)} aria-label="Carregando" />;
}

export function Separator({ className, vertical }: { className?: string; vertical?: boolean }) {
  return <div role="separator" className={cn("shrink-0 bg-border", vertical ? "h-full w-px" : "h-px w-full", className)} />;
}

/** In place of something that could not be read. */
export function ReadError({
  title,
  error,
  action,
  className,
}: {
  title: string;
  error: Error;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <EmptyState title={title} description={`Nada foi alterado. ${error.message}`} action={action} className={className} />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 px-6 py-14 text-center", className)}>
      {icon && (
        <div className="hatch flex size-10 items-center justify-center rounded-lg text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] [&_svg]:size-4.5">
          {icon}
        </div>
      )}
      <div className="flex max-w-sm flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Thin section header: title left, meta/actions right, hairline below. */
export function SectionHeader({
  title,
  count,
  actions,
  className,
}: {
  title: ReactNode;
  count?: number;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex h-8 items-center gap-2 border-b border-border", className)}>
      <h3 className="text-xs font-semibold tracking-normal text-foreground">{title}</h3>
      {count != null && <span className="tabular text-xs text-faint-foreground">{count}</span>}
      <div className="ml-auto flex items-center gap-1">{actions}</div>
    </div>
  );
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("rounded-xl bg-card shadow-[var(--e1),var(--top)]", className)} {...props} />;
}
