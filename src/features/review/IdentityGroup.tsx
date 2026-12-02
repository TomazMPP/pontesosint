/** Records the person decided are the same as this one, with the undo action. Nothing when there are none. */
import { useState } from "react";
import { Equal } from "lucide-react";
import { useDb } from "@/app/query";
import { EntityChip } from "@/components/domain/entity-chip";
import { ReasonDialog } from "@/components/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { MATCH_TIER_LABEL, actorLabel } from "@/domain/model";
import { userCtx } from "@/lib/db";
import { formatDate, formatDateTime } from "@/lib/utils";
import { MATCH_TABLES, resolvedGroup, undoDecision, type JudgementView } from "@/repo/matches";
import { decisionLabels, endLabel } from "./identity";

export interface IdentityGroupProps {
  entityId: string;
}

export function IdentityGroup({ entityId }: IdentityGroupProps) {
  const { data } = useDb(["identity-group", entityId], (db) => resolvedGroup(db, entityId), MATCH_TABLES);
  const [undoing, setUndoing] = useState<JudgementView | null>(null);
  if (!data || data.links.length === 0) return null;

  return (
    <ul aria-label="Identidade resolvida" className="flex flex-col gap-1 text-xs text-muted-foreground">
      {data.links.map((link) => {
        const others = [link.a, link.b].filter((end) => end.id !== entityId);
        return (
          <li key={link.id} className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Equal className="size-3 shrink-0" aria-hidden />
            <span>{decisionLabels(link.a.type).positive}</span>
            {others.map((end) => (
              <EntityChip key={end.id} id={end.id} type={end.type} label={endLabel(end)} className="max-w-56 text-xs" />
            ))}
            {link.tier && <span>· {MATCH_TIER_LABEL[link.tier]}</span>}
            {link.decided_by && <span>· {actorLabel(link.decided_by)}</span>}
            {link.decided_at && (
              <time className="tabular" dateTime={link.decided_at} title={formatDateTime(link.decided_at)}>
                · {formatDate(link.decided_at)}
              </time>
            )}
            <Button
              variant="ghost"
              size="xs"
              aria-label={`Desfazer a união com ${others.map(endLabel).join(" e ")}`}
              onClick={() => setUndoing(link)}
            >
              Desfazer
            </Button>
          </li>
        );
      })}
      <ReasonDialog
        open={!!undoing}
        onOpenChange={(open) => {
          if (!open) setUndoing(null);
        }}
        title="Desfazer a união"
        description="Os registros voltam a ser separados. Nenhuma afirmação é perdida e a decisão fica no histórico."
        confirmLabel="Desfazer"
        onConfirm={(reason) => undoDecision(userCtx(reason), undoing!.id)}
      />
    </ul>
  );
}
