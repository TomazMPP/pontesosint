/** What attributes and relations have in common: state, data, decisions and citations. */
import { useState } from "react";
import { Link } from "react-router";
import { useAction } from "@/app/query";
import { investigationHref } from "@/app/links";
import { actorLabel, CREDIBILITY_LABEL, type StatementBase } from "@/domain/model";
import { citationsFor } from "@/repo/evidence";
import {
  restoreAttribute,
  restoreRelation,
  retractAttribute,
  retractRelation,
  reviewAttribute,
  reviewRelation,
  updateAttribute,
  updateRelation,
} from "@/repo/statements";
import { db, userCtx } from "@/lib/db";
import { confirmAction } from "@/lib/confirm";
import { formatDateTime } from "@/lib/utils";
import { ReasonDialog } from "@/components/domain/reason-dialog";
import { ConfidenceMeter, OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { formatPeriod } from "@/features/entities/profile/dates";
import { liveCitations } from "@/features/entities/profile/fact";
import { factReminder, rationaleOf, withRationale } from "@/features/entities/profile/statement";
import { CitationList } from "@/features/evidence/CitationList";
import { Notice, ReviewActions, Row } from "./parts";

type StatementType = "attribute" | "relation";
type StatementView = StatementBase & { investigation_title: string | null };

const WRITES = {
  attribute: { update: updateAttribute, retract: retractAttribute, restore: restoreAttribute, review: reviewAttribute },
  relation: { update: updateRelation, retract: retractRelation, restore: restoreRelation, review: reviewRelation },
};

async function confirmPromotion(type: StatementType, id: string, text: string): Promise<boolean> {
  const citations = liveCitations(await citationsFor(db, type, [id]));
  return confirmAction("Promover a fato", factReminder(text, citations), "Promover");
}

function StatementData({ s }: { s: StatementView }) {
  const validity = formatPeriod(s.valid_from, s.valid_to);
  const rationale = rationaleOf(s.qualifiers);
  return (
    <dl>
      <Row label="Status">
        <StatusBadge status={s.status} />
      </Row>
      <Row label="Confiança">
        <ConfidenceMeter value={s.confidence} />
      </Row>
      <Row label="Credibilidade">{s.credibility ? CREDIBILITY_LABEL[s.credibility] : "—"}</Row>
      {validity && <Row label="Validade">{validity}</Row>}
      <Row label="Escopo">
        {s.investigation_id ? (
          <Link to={investigationHref(s.investigation_id)} className="underline-offset-4 hover:underline">
            {s.investigation_title}
          </Link>
        ) : (
          "Base global"
        )}
      </Row>
      <Row label="Origem">
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {s.origin === "user" ? "Você" : <OriginBadge origin={s.origin} />}
          <ReviewBadge state={s.review_state} />
        </span>
      </Row>
      <Row label="Criada">
        <span className="tabular">{formatDateTime(s.created_at)}</span>
      </Row>
      {s.updated_at !== s.created_at && (
        <Row label="Alterada">
          <span className="tabular">{formatDateTime(s.updated_at)}</span> por {actorLabel(s.updated_by)}
        </Row>
      )}
      {rationale && (
        <Row label="Justificativa">
          <span className="selectable whitespace-pre-wrap">{rationale}</span>
        </Row>
      )}
      {Object.entries(withRationale(s.qualifiers, "")).map(([key, value]) => (
        <Row key={key} label={key}>
          <span className="selectable">{typeof value === "string" ? value : JSON.stringify(value)}</span>
        </Row>
      ))}
    </dl>
  );
}

export function StatementSection({
  type,
  statement: s,
  text,
}: {
  type: StatementType;
  statement: StatementView;
  /** The statement in words, for the confirmation that makes it a fact. */
  text: string;
}) {
  const [retracting, setRetracting] = useState(false);
  const writes = WRITES[type];
  const review = useAction((state: "accepted" | "rejected") => writes.review(userCtx(), s.id, state), {
    error: "Não foi possível registrar a revisão",
  });
  const restore = useAction(() => writes.restore(userCtx(), s.id), {
    success: "Afirmação restaurada",
    error: "Não foi possível restaurar",
  });
  const promote = useAction(
    async () => {
      if (await confirmPromotion(type, s.id, text)) await writes.update(userCtx(), s.id, { status: "fact" });
    },
    { error: "Não foi possível promover" },
  );

  return (
    <>
      {s.retracted_at ? (
        <Notice
          title={`Retratada em ${formatDateTime(s.retracted_at)}`}
          detail={s.retraction_reason}
          action={
            <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
              Restaurar
            </Button>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <ReviewActions state={s.review_state} busy={review.isPending} onReview={(state) => review.mutate(state)} />
          {s.status !== "fact" && s.review_state === "accepted" && (
            <Button size="xs" disabled={promote.isPending} onClick={() => promote.mutate(undefined)}>
              Promover a fato
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={() => setRetracting(true)}>
            Retratar
          </Button>
        </div>
      )}
      <StatementData s={s} />
      <section>
        <SectionHeader title="Evidências" />
        <CitationList targetType={type} targetId={s.id} />
      </section>
      <ReasonDialog
        open={retracting}
        onOpenChange={setRetracting}
        title="Retratar afirmação"
        description="Ela sai das listas e da busca, mas continua no histórico e pode ser restaurada."
        onConfirm={(reason) => writes.retract(userCtx(), s.id, reason)}
      />
    </>
  );
}
