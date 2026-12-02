/** One pair of records: comparison, signals, levels and the person's decision. */
import { useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { useDb } from "@/app/query";
import { ReasonDialog } from "@/components/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, SectionHeader, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { MATCH_TIERS, MATCH_TIER_LABEL, actorLabel, type EntityType } from "@/domain/model";
import { userCtx } from "@/lib/db";
import { formatDateTime } from "@/lib/utils";
import { NotFoundError } from "@/repo/core";
import {
  PAIR_TABLES,
  assess,
  getPair,
  isClosed,
  orderPair,
  undoDecision,
  type MatchJudgement,
  type PairView,
} from "@/repo/matches";
import { ComparisonTable } from "./ComparisonTable";
import { DecisionDialog, type Decision } from "./DecisionDialog";
import { SignalDialog } from "./SignalDialog";
import { SignalList } from "./SignalList";
import { TIER_RULE, decisionLabels, judgementLabel, probabilityText } from "./identity";

const DECISIONS: Decision[] = ["positive", "negative", "unsure"];

/** Who said what about the pair so far. The proposer's rationale is outside text. */
function JudgementSummary({ judgement: j, type }: { judgement: MatchJudgement; type: EntityType }) {
  const facts = j.decided_at
    ? [
        judgementLabel(j.judgement, type),
        j.tier && MATCH_TIER_LABEL[j.tier],
        j.score != null && `probabilidade ${probabilityText(j.score)}`,
        j.decided_by && actorLabel(j.decided_by),
        formatDateTime(j.decided_at),
      ]
    : [`Proposto por: ${actorLabel(j.proposed_by)}`, formatDateTime(j.created_at)];
  return (
    <div className="flex flex-col gap-1 border-b border-border/60 px-6 py-3">
      <p className="tabular text-xs text-muted-foreground">{facts.filter(Boolean).join(" · ")}</p>
      {j.rationale && <p className="selectable text-sm break-words whitespace-pre-wrap">{j.rationale}</p>}
    </div>
  );
}

function TierRules({ pair }: { pair: PairView }) {
  const { allowed, suggested } = assess(pair.signals);
  return (
    <dl className="flex flex-col">
      {MATCH_TIERS.map((tier) => (
        <div
          key={tier}
          className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 border-b border-border/60 py-1.5 last:border-b-0"
        >
          <dt className="flex flex-col items-start gap-1 text-sm">
            {MATCH_TIER_LABEL[tier]}
            {tier === suggested && <Badge variant="outline">Sugerido</Badge>}
          </dt>
          <dd className="text-xs text-muted-foreground">
            {TIER_RULE[tier]}
            {!allowed.includes(tier) && (
              <span className="text-faint-foreground"> Os sinais atuais não permitem este nível.</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Block({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 px-6 pt-5">
      <SectionHeader title={title} actions={actions} />
      {children}
    </section>
  );
}

export function PairCompare({ aId, bId, onClose }: { aId: string; bId: string; onClose: () => void }) {
  const [a, b] = orderPair(aId, bId);
  const { data: pair, error } = useDb(["review", "pair", a, b], (db) => getPair(db, a, b), PAIR_TABLES);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3 pl-6">
        <h2 className="text-sm font-semibold">Comparação</h2>
        {pair && (
          <span className="truncate text-xs text-muted-foreground">
            {judgementLabel(pair.judgement?.judgement ?? "pending", pair.a.entity.type)}
          </span>
        )}
        <Tip content="Fechar comparação">
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Fechar comparação" onClick={onClose}>
            <X />
          </Button>
        </Tip>
      </div>
      {pair ? (
        <PairBody pair={pair} />
      ) : error ? (
        <EmptyState
          title="Não foi possível comparar"
          description={
            error instanceof NotFoundError ? "Um dos registros não existe mais." : `Nada foi alterado. ${error.message}`
          }
        />
      ) : (
        <Spinner className="mx-6 my-4" />
      )}
    </div>
  );
}

function PairBody({ pair }: { pair: PairView }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [decision, setDecision] = useState<Decision>("positive");

  const { judgement } = pair;
  const [a, b] = [pair.a.entity, pair.b.entity];
  const closed = isClosed(judgement);
  const deleted = !!(a.deleted_at || b.deleted_at);
  const labels = decisionLabels(a.type);

  return (
    <>
      <div ref={bodyRef} tabIndex={-1} className="@container min-h-0 flex-1 overflow-auto pb-6 outline-none">
        {judgement && <JudgementSummary judgement={judgement} type={a.type} />}
        <ComparisonTable pair={pair} />
        <Block
          title="Sinais"
          actions={
            !closed &&
            !deleted && (
              <Button variant="ghost" size="xs" onClick={() => setAdding(true)}>
                <Plus /> Acrescentar sinal
              </Button>
            )
          }
        >
          <SignalList pair={pair} />
        </Block>
        {!closed && (
          <Block title="Níveis">
            <TierRules pair={pair} />
          </Block>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-6 py-2.5">
        {closed ? (
          <>
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              Desfazer devolve os registros ao estado anterior, sem perder afirmações.
            </p>
            <Button onClick={() => setUndoing(true)}>Desfazer</Button>
          </>
        ) : deleted ? (
          <p className="text-xs text-muted-foreground">Um dos registros foi excluído. Restaure-o para decidir.</p>
        ) : (
          DECISIONS.map((d) => (
            <Button
              key={d}
              className="min-w-0 flex-1"
              onClick={() => {
                setDecision(d);
                setDeciding(true);
              }}
            >
              <span className="truncate">{labels[d]}</span>
            </Button>
          ))
        )}
      </div>
      <SignalDialog open={adding} onOpenChange={setAdding} aId={a.id} bId={b.id} />
      <DecisionDialog
        open={deciding}
        decision={decision}
        pair={pair}
        onClose={() => setDeciding(false)}
        doneFocus={bodyRef}
      />
      <ReasonDialog
        open={undoing}
        onOpenChange={setUndoing}
        title="Desfazer a decisão"
        description="O par volta a ficar em aberto. A decisão desfeita fica no histórico."
        confirmLabel="Desfazer"
        onConfirm={(reason) => undoDecision(userCtx(reason), judgement!.id)}
      />
    </>
  );
}
