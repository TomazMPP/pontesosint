import { useRef, useState, type FormEvent, type RefObject } from "react";
import { EntityChip } from "@/components/domain/entity-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { MATCH_TIER_LABEL } from "@/domain/model";
import { userCtx } from "@/lib/db";
import { assess, decideMatch, type MatchDecision, type PairView } from "@/repo/matches";
import { TIER_RULE, decisionLabels } from "./identity";

export type Decision = MatchDecision["judgement"];

const CONSEQUENCE: Record<Decision, string> = {
  positive: "Os registros passam a formar um grupo. Nenhuma afirmação muda de lugar e a união pode ser desfeita.",
  negative: "O par deixa de ser sugerido. A decisão pode ser desfeita.",
  unsure: "O par continua na lista, como inconclusivo.",
};

/** The person's decision about a pair. */
export function DecisionDialog({
  open,
  decision,
  pair,
  onClose,
  doneFocus,
}: {
  open: boolean;
  decision: Decision;
  pair: PairView;
  onClose: () => void;
  /** Where focus goes once the decision is stored, since its button is gone. */
  doneFocus: RefObject<HTMLElement | null>;
}) {
  const decided = useRef(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        size="md"
        finalFocus={() => {
          if (!decided.current) return true;
          decided.current = false;
          // The container itself: the dialog would focus the first link inside it.
          queueMicrotask(() => doneFocus.current?.focus());
          return false;
        }}
      >
        <DecisionForm
          decision={decision}
          pair={pair}
          busy={busy}
          setBusy={setBusy}
          onDone={() => {
            decided.current = true;
            onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function DecisionForm({
  decision,
  pair,
  busy,
  setBusy,
  onDone,
}: {
  decision: Decision;
  pair: PairView;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onDone: () => void;
}) {
  const { allowed, suggested } = assess(pair.signals);
  const [tier, setTier] = useState(suggested);
  const [confirmed, setConfirmed] = useState(false);
  const [rationale, setRationale] = useState("");
  const [error, setError] = useState<string | null>(null);
  const positive = decision === "positive";
  const label = decisionLabels(pair.a.entity.type)[decision];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await decideMatch(userCtx(), {
        aId: pair.a.entity.id,
        bId: pair.b.entity.id,
        judgement: decision,
        tier: positive ? tier : undefined,
        rationale,
        confirmed,
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="contents" onSubmit={(e) => void submit(e)}>
      <DialogHeader>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>{CONSEQUENCE[decision]}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-1">
          {[pair.a.entity, pair.b.entity].map((e) => (
            <EntityChip key={e.id} id={e.id} type={e.type} label={e.label} link={false} className="bg-accent" />
          ))}
        </div>
        {positive && pair.alsoJoins.length > 0 && (
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <p>Estes registros, já unidos a um dos dois, entram no mesmo grupo:</p>
            <div className="flex flex-wrap gap-1">
              {pair.alsoJoins.map((e) => (
                <EntityChip key={e.id} {...e} link={false} className="bg-accent" />
              ))}
            </div>
          </div>
        )}
        {positive && (
          <Field label="Nível" hint={TIER_RULE[tier]}>
            <Select
              value={tier}
              onValueChange={setTier}
              options={allowed.map((value) => ({ value, label: MATCH_TIER_LABEL[value] }))}
            />
          </Field>
        )}
        {positive && tier === "verified" && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 accent-foreground"
            />
            Conferi o sinal forte e confirmo esta identidade.
          </label>
        )}
        <Field label={positive ? "Justificativa" : "Justificativa (opcional)"} error={error}>
          <Textarea
            value={rationale}
            onChange={(e) => {
              setRationale(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit(e);
            }}
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={busy}>
          {label}
        </Button>
      </DialogFooter>
    </form>
  );
}
