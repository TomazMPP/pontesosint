/** The plan of the latest run. An edit reaches the model before its next answer. */
import { useState } from "react";
import { Check, Circle, CircleDot, Plus, X } from "lucide-react";
import { useAction } from "@/app/query";
import { PLAN_STATES, type PlanStep } from "@/agent/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { Plan } from "@/repo/agent";
import { Disclosure } from "./bits";
import { PLAN_STATE } from "./format";
import { loadRunner } from "./runtime";

/** The limits of `update_plan`. */
const MAX_STEPS = 12;
const MAX_TEXT = 200;

const STATE_ICON = {
  pending: <Circle className="mt-0.5 size-3.5 shrink-0 text-faint-foreground" aria-hidden />,
  doing: <CircleDot className="mt-0.5 size-3.5 shrink-0" aria-hidden />,
  done: <Check className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
};

const STATE_OPTIONS = PLAN_STATES.map((value) => ({ value, label: PLAN_STATE[value] }));

export function PlanView({ runId, plan, editable }: { runId: string; plan: Plan; editable: boolean }) {
  const [draft, setDraft] = useState<PlanStep[] | null>(null);
  const done = plan.steps.filter((s) => s.state === "done").length;
  return (
    <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border px-3 py-1">
      <Disclosure
        defaultOpen
        summary={
          <span>
            Plano · {done} de {plan.steps.length} {plan.steps.length === 1 ? "feito" : "feitos"}
            {plan.edited && " · editado, vai na próxima resposta"}
          </span>
        }
      >
        {draft ? (
          <PlanEditor runId={runId} steps={draft} onChange={setDraft} onClose={() => setDraft(null)} />
        ) : (
          <>
            <ol className="flex flex-col gap-1">
              {plan.steps.map((step, i) => (
                <li key={i} className="flex items-start gap-1.5 text-sm">
                  {STATE_ICON[step.state]}
                  <span className="sr-only">{PLAN_STATE[step.state]}:</span>
                  <span className={cn("min-w-0 break-words", step.state === "done" && "text-muted-foreground")}>
                    {step.text}
                  </span>
                </li>
              ))}
            </ol>
            {editable && (
              <Button size="xs" variant="ghost" className="self-start" onClick={() => setDraft(plan.steps)}>
                Editar plano
              </Button>
            )}
          </>
        )}
      </Disclosure>
    </div>
  );
}

function PlanEditor({
  runId,
  steps,
  onChange,
  onClose,
}: {
  runId: string;
  steps: PlanStep[];
  onChange: (steps: PlanStep[]) => void;
  onClose: () => void;
}) {
  const save = useAction(async (next: PlanStep[]) => (await loadRunner()).editPlan(runId, next), {
    error: "Não foi possível salvar o plano",
  });
  const set = (i: number, patch: Partial<PlanStep>) =>
    onChange(steps.map((step, at) => (at === i ? { ...step, ...patch } : step)));
  const written = steps.map((s) => ({ ...s, text: s.text.trim() })).filter((s) => s.text !== "");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (written.length > 0) save.mutate(written, { onSuccess: onClose });
      }}
    >
      <ol className="flex flex-col gap-1">
        {steps.map((step, i) => (
          <li key={i} className="flex items-center gap-1">
            <Input
              aria-label={`Passo ${i + 1}`}
              value={step.text}
              maxLength={MAX_TEXT}
              onChange={(e) => set(i, { text: e.target.value })}
              className="min-w-0 flex-1"
            />
            <Select
              aria-label={`Estado do passo ${i + 1}`}
              value={step.state}
              onValueChange={(state) => set(i, { state })}
              options={STATE_OPTIONS}
              className="w-24 shrink-0"
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Remover o passo ${i + 1}`}
              onClick={() => onChange(steps.filter((_, at) => at !== i))}
            >
              <X />
            </Button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="xs" variant="default" disabled={written.length === 0 || save.isPending}>
          Salvar
        </Button>
        <Button size="xs" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        {steps.length < MAX_STEPS && (
          <Button
            size="xs"
            variant="ghost"
            className="ml-auto"
            onClick={() => onChange([...steps, { text: "", state: "pending" }])}
          >
            <Plus /> Passo
          </Button>
        )}
      </div>
    </form>
  );
}
