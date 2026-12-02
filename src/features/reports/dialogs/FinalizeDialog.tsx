/** Confirms what finalizing freezes, or says what stops it. */
import { useState } from "react";
import { useAction } from "@/app/query";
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
import { SECTION_LABEL } from "@/domain/report/doc";
import { blockers, type ReportIssue } from "@/repo/report-validate";
import { issueSummary } from "../panels/IssuePanel";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Undefined while the text is checked. */
  issues: ReportIssue[] | undefined;
  onFinalize: (note: string) => Promise<unknown>;
}

function FinalizeForm({ issues, onClose, onFinalize }: Omit<Props, "open">) {
  const [note, setNote] = useState("");
  const { mutate, isPending } = useAction(onFinalize, { error: "Não foi possível finalizar" });
  const blocked = blockers(issues ?? []).length > 0;
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        mutate(note, { onSuccess: onClose });
      }}
    >
      <DialogHeader>
        <DialogTitle>Finalizar relatório</DialogTitle>
        <DialogDescription>
          Guarda uma versão com todos os valores e um hash. Ela não muda mais; para editar, abra uma nova revisão.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 text-sm">
          <p role="status">{issues ? issueSummary(issues) : "Verificando o relatório"}</p>
          {issues && issues.length > 0 && (
            <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-muted-foreground">
              {(blocked ? blockers(issues) : issues).map((issue, i) => (
                <li key={i}>
                  {issue.message}
                  {issue.section && ` (${SECTION_LABEL[issue.section]})`}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Field label="Nota da versão" hint="Opcional.">
          <Textarea value={note} maxLength={1000} rows={2} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={!issues || blocked || isPending}>
          Finalizar
        </Button>
      </DialogFooter>
    </form>
  );
}

export function FinalizeDialog({ open, ...form }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && form.onClose()}>
      <DialogContent>
        <FinalizeForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
