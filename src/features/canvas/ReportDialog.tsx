/** A picture of the canvas into a draft report of the same investigation, which the person chooses. */
import { useState } from "react";
import { useDb } from "@/app/query";
import { listReports, REPORT_TABLES } from "@/repo/reports";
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
import { ReadError, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { canvasRoot } from "./commands";
import { draftOptions } from "./report-options";

export function ReportDialog({
  investigationId,
  canvasName,
  noImage,
  onInsert,
  onClose,
}: {
  investigationId: string;
  canvasName: string;
  /** Why there can be no picture now. */
  noImage: string | null;
  onInsert: (reportId: string, caption: string) => Promise<void>;
  onClose: () => void;
}) {
  const { data: reports, error } = useDb(
    ["report-drafts", investigationId],
    (db) => listReports(db, { investigationId }),
    REPORT_TABLES,
  );
  const drafts = (reports ?? []).filter((r) => r.status === "draft");
  const [chosen, setChosen] = useState<string | null>(null);
  const [caption, setCaption] = useState(canvasName);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // With one draft there is nothing to choose; a draft that went away is not chosen.
  const report = drafts.length === 1 ? drafts[0] : drafts.find((r) => r.id === chosen);

  const submit = async () => {
    if (!report) return;
    setBusy(true);
    setProblem(null);
    try {
      await onInsert(report.id, caption.trim());
      toast.show("Imagem inserida no relatório", report.title);
      onClose();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (error) body = <ReadError title="Não foi possível ler os relatórios" error={error} className="py-6" />;
  else if (!reports) body = <Spinner />;
  else if (drafts.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        Esta investigação não tem relatório em rascunho. Crie um em Relatórios e volte aqui.
      </p>
    );
  } else {
    body = (
      <>
        <Field label="Relatório" htmlFor="report-picture-report">
          <Select
            id="report-picture-report"
            value={report?.id ?? null}
            onValueChange={(id) => {
              setChosen(id);
              setProblem(null);
            }}
            options={draftOptions(drafts)}
            placeholder="Escolher relatório"
          />
        </Field>
        <Field label="Legenda" hint="Diga o que a imagem mostra. Vira o texto alternativo.">
          <Textarea value={caption} maxLength={2000} rows={3} onChange={(e) => setCaption(e.target.value)} />
        </Field>
      </>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" finalFocus={canvasRoot}>
        <DialogHeader>
          <DialogTitle>Inserir em relatório</DialogTitle>
          <DialogDescription>
            Uma imagem do canvas vai para o fim da seção Grafo de um rascunho desta investigação.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {body}
          <p role="status" className="text-sm empty:hidden">
            {noImage ?? problem}
          </p>
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>Cancelar</DialogClose>
          <Button variant="default" disabled={busy || noImage !== null || !report} onClick={() => void submit()}>
            {busy && <Spinner />}
            Inserir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
