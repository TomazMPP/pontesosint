/** More room for a run that stopped at a limit. */
import { useState } from "react";
import { useAction } from "@/app/query";
import type { Budget } from "@/agent/types";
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
import type { AgentRun } from "@/repo/agent";
import { BudgetFields } from "./BudgetFields";
import { draftOf, extendBudget, readDraft, type BudgetErrors } from "./config";
import { loadRunner } from "./runtime";

export function ExtendDialog({ run, more, onClose }: { run: AgentRun; more: Budget; onClose: () => void }) {
  const [draft, setDraft] = useState(() => draftOf(extendBudget(run.budget, more)));
  const [errors, setErrors] = useState<BudgetErrors>({});
  const extend = useAction(async (budget: Budget) => (await loadRunner()).resume(run.id, budget), {
    error: "Não foi possível continuar a execução",
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            const read = readDraft(draft);
            setErrors(read.errors ?? {});
            if (!read.budget) return;
            // The choice about the network was made for this run.
            extend.mutate({ ...read.budget, autoNetwork: run.budget.autoNetwork }, { onSuccess: onClose });
          }}
        >
          <DialogHeader>
            <DialogTitle>Estender e continuar</DialogTitle>
            <DialogDescription>Os limites valem para a execução inteira, com o que ela já usou.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <BudgetFields draft={draft} errors={errors} onChange={setDraft} />
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>Cancelar</DialogClose>
            <Button type="submit" variant="default" disabled={extend.isPending}>
              Continuar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
