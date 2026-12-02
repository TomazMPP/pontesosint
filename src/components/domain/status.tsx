/**
 * Epistemic status is shown by shape, not colour: fact solid, claim outline,
 * inference dashed, hypothesis hatched. Works in both themes and in print.
 */
import type { ReviewState, Origin } from "@/repo/core";
import { STATUS_HINT, STATUS_LABEL, type Status } from "@/domain/model";
import { Tip } from "@/components/ui/tooltip";
import { Badge } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

export function StatusMark({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-[3px]",
        status === "fact" && "bg-foreground",
        status === "claim" && "shadow-[inset_0_0_0_1.5px_var(--foreground)]",
        status === "inference" && "border-[1.5px] border-dashed border-foreground",
        status === "hypothesis" && "hatch shadow-[inset_0_0_0_1px_var(--muted-foreground)]",
        className,
      )}
    />
  );
}

export function StatusBadge({ status, className, compact }: { status: Status; className?: string; compact?: boolean }) {
  return (
    <Tip content={STATUS_HINT[status]}>
      <span
        className={cn("inline-flex items-center gap-1.5 text-2xs font-medium text-muted-foreground", className)}
        aria-label={`Status: ${STATUS_LABEL[status]}`}
      >
        <StatusMark status={status} />
        {!compact && STATUS_LABEL[status]}
      </span>
    </Tip>
  );
}

/** Thin bar plus number. `null` renders as an em dash. */
export function ConfidenceMeter({ value, className }: { value: number | null | undefined; className?: string }) {
  if (value == null) return <span className={cn("text-2xs text-faint-foreground", className)}>—</span>;
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} aria-label={`Confiança ${value}%`}>
      <span className="relative h-1 w-10 overflow-hidden rounded-full bg-accent">
        <span className="absolute inset-y-0 left-0 rounded-full bg-foreground/70" style={{ width: `${value}%` }} />
      </span>
      <span className="tabular text-2xs text-muted-foreground">{value}</span>
    </span>
  );
}

const ORIGIN_LABEL: Record<Origin, string> = {
  user: "Você",
  agent: "Agente",
  tool: "Ferramenta",
  import: "Importado",
};

export function OriginBadge({ origin, className }: { origin: Origin; className?: string }) {
  if (origin === "user") return null;
  return (
    <Badge variant="outline" className={className}>
      {ORIGIN_LABEL[origin]}
    </Badge>
  );
}

export function ReviewBadge({ state, className }: { state: ReviewState; className?: string }) {
  if (state === "accepted") return null;
  return (
    <Badge variant={state === "pending" ? "warning" : "destructive"} className={className}>
      {state === "pending" ? "Aguardando revisão" : "Rejeitado"}
    </Badge>
  );
}
