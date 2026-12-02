import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Header of a main-area page: title, optional meta line and actions. */
export function PageHeader({
  title,
  description,
  icon,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("shrink-0 border-b border-border px-6 pt-5", children ? "pb-0" : "pb-4", className)}>
      <div className="flex items-start gap-3">
        {icon}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold tracking-[-0.015em] text-foreground">{title}</h1>
          {description && <div className="mt-0.5 text-sm text-muted-foreground">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </header>
  );
}

/** Scrollable body of a page. */
export function PageBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("min-h-0 flex-1 overflow-auto", className)}>{children}</div>;
}

/** Full-height page column. */
export function Page({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex h-full min-h-0 flex-col", className)}>{children}</div>;
}
