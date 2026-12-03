/** Marks of a run and of its results. Only an error has colour: a blocked site is not a failure of the app. */
import {
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleSlash,
  Lock,
  Timer,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Outcome } from "@/lib/ipc";
import type { Triage, ToolRun } from "@/repo/tools";
import { ReviewBadge } from "@/components/domain/status";
import { Badge, Spinner } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { TOOL_RUN_STATUS_LABEL, TRIAGE_LABEL } from "@/domain/model";
import { OUTCOME_LABEL, type ResultRow } from "./results";

export function RunStatusMark({ status }: { status: ToolRun["status"] }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", status === "failed" ? "text-destructive" : "text-muted-foreground")}>
      {status === "running" && <Spinner />}
      {TOOL_RUN_STATUS_LABEL[status]}
    </span>
  );
}

const OUTCOME_ICON: Record<Outcome, LucideIcon> = {
  found: CircleCheck,
  conflicting: CircleAlert,
  partial: CircleDashed,
  not_found: CircleMinus,
  blocked: Lock,
  rate_limited: Timer,
  error: TriangleAlert,
  skipped: CircleSlash,
};

export function OutcomeMark({ outcome, compact }: { outcome: Outcome; compact?: boolean }) {
  const Icon = OUTCOME_ICON[outcome];
  const label = OUTCOME_LABEL[outcome];
  return (
    <span
      title={compact ? label : undefined}
      className={cn("inline-flex items-center gap-1.5", outcome === "found" ? "text-foreground" : "text-muted-foreground")}
    >
      <Icon aria-hidden className={cn("size-3.5 shrink-0", outcome === "error" && "text-destructive")} />
      <span className={cn(compact && "sr-only")}>{label}</span>
    </span>
  );
}

/** What a person decided about the result. The account has its own review state. */
export function TriageMark({ triage }: { triage: Triage }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs",
        triage === "accepted" ? "text-foreground" : "text-muted-foreground",
      )}
    >
      {triage === "accepted" && <Check aria-hidden className="size-3.5 shrink-0" />}
      {triage === "dismissed" && <X aria-hidden className="size-3.5 shrink-0" />}
      {TRIAGE_LABEL[triage]}
    </span>
  );
}

/** Review state of the account in the database, which other screens can change. */
export function AccountMark({ row }: { row: ResultRow }) {
  if (!row.entity_id || !row.entity_review_state) return null;
  if (row.entity_deleted_at) return <Badge variant="outline">Conta excluída</Badge>;
  if (row.entity_review_state === "accepted") return <Badge variant="outline">Conta aceita</Badge>;
  return <ReviewBadge state={row.entity_review_state} />;
}
