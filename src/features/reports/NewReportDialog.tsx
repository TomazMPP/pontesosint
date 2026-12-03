import { useState } from "react";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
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
import { Field, Input } from "@/components/ui/input";
import { ReadError } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { userCtx } from "@/lib/db";
import { INVESTIGATION_TABLES, listInvestigations } from "@/repo/investigations";
import { createReport, type Report } from "@/repo/reports";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (report: Report) => void;
}

export function NewReportDialog({ open, onOpenChange, onCreated }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <NewReportForm onCreated={onCreated} />
      </DialogContent>
    </Dialog>
  );
}

function NewReportForm({ onCreated }: Pick<Props, "onCreated">) {
  const active = useUi((s) => s.investigationId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const { data: investigations = [], error } = useDb(
    ["investigations", "report-dialog"],
    (db) => listInvestigations(db),
    INVESTIGATION_TABLES,
  );
  const investigation = investigations.find((i) => i.id === (chosen ?? active)) ?? investigations[0];
  const title = typed ?? (investigation ? `Relatório: ${investigation.title}` : "");
  const { mutate, isPending } = useAction(
    (input: { investigationId: string; title: string }) => createReport(userCtx(), input),
    { error: "Não foi possível criar o relatório" },
  );

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (investigation) mutate({ investigationId: investigation.id, title: title.trim() }, { onSuccess: onCreated });
      }}
    >
      <DialogHeader>
        <DialogTitle>Novo relatório</DialogTitle>
        <DialogDescription>
          O rascunho já vem com as seções preenchidas com o que a investigação tem aceito.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {error && <ReadError title="Não foi possível ler as investigações" error={error} className="py-4" />}
        <Field label="Investigação" htmlFor="report-investigation">
          <Select
            id="report-investigation"
            value={investigation?.id ?? ""}
            onValueChange={setChosen}
            options={investigations.map((i) => ({ value: i.id, label: i.title }))}
            placeholder="Nenhuma investigação"
            disabled={investigations.length === 0}
          />
        </Field>
        <Field label="Título" htmlFor="report-title">
          <Input id="report-title" value={title} maxLength={300} required onChange={(e) => setTyped(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={!investigation || !title.trim() || isPending}>
          Criar relatório
        </Button>
      </DialogFooter>
    </form>
  );
}
